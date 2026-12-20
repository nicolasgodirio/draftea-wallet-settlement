-- C1. Cada llamada de ingreso y cada finalización usan transacciones distintas.
-- La clave (731, id) identifica un mercado en toda la base.
CREATE TABLE market (
    id int PRIMARY KEY,
    accepting boolean NOT NULL DEFAULT true,
    revision int NOT NULL DEFAULT 0,
    disputed boolean NOT NULL DEFAULT false,
    applied bigint NOT NULL DEFAULT 0,
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= applied),
    target_revision int NOT NULL DEFAULT 0,
    target_disputed boolean NOT NULL DEFAULT false
);
CREATE INDEX pending_markets ON market(id) WHERE generation > applied;
CREATE TABLE market_command (
    market_id int NOT NULL REFERENCES market,
    request_id text NOT NULL,
    revision int NOT NULL CHECK (revision >= 0),
    body text NOT NULL,
    official boolean NOT NULL,
    received_at timestamptz NOT NULL,
    outcome text NOT NULL,
    generation bigint,
    finished_at timestamptz,
    received_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
    PRIMARY KEY (market_id, request_id),
    UNIQUE (market_id, generation)
);
CREATE INDEX command_evidence ON market_command(market_id, revision, body);
CREATE TABLE settlement_job (
    market_id int NOT NULL,
    revision int NOT NULL,
    body text NOT NULL,
    PRIMARY KEY (market_id, revision)
);
CREATE VIEW pending_transition AS
    SELECT id AS market_id, applied+1 AS generation FROM market WHERE generation > applied;
CREATE VIEW active_job AS
    SELECT j.* FROM settlement_job j JOIN market m ON m.id=j.market_id
    WHERE m.applied=m.generation AND NOT m.disputed AND j.revision=m.revision;

-- Fuera de esta prueba, validar autenticidad, integridad y ventana antes de entrar.
-- v=0 es cierre sin resultado. El primer resultado también cierra el mercado.
CREATE FUNCTION request_change(mid int, req text, v int, payload text, resolution boolean DEFAULT false)
RETURNS market_command LANGUAGE plpgsql AS $$
DECLARE
    m market%ROWTYPE;
    cmd market_command%ROWTYPE;
    verdict text;
    next_gen bigint;
    received timestamptz := clock_timestamp();
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'READ COMMITTED required';
    END IF;
    IF req IS NULL OR req='' OR v IS NULL OR v<0 OR payload IS NULL OR resolution IS NULL OR
       (v=0 AND (payload<>'close' OR resolution)) OR
       (v>0 AND payload NOT IN ('win','loss','void')) THEN
        RAISE EXCEPTION 'invalid market command';
    END IF;
    -- Solo serializa ingresos y publicación. Nunca solicita advisory ni wallet.
    SELECT * INTO STRICT m FROM market WHERE id=mid FOR NO KEY UPDATE;
    SELECT * INTO cmd FROM market_command WHERE market_id=mid AND request_id=req;
    IF FOUND THEN
        IF (cmd.revision,cmd.body,cmd.official) IS DISTINCT FROM (v,payload,resolution) THEN
            RAISE EXCEPTION 'market command id reused with different terms' USING ERRCODE='22023';
        END IF;
        RETURN cmd;
    END IF;

    -- Clasificar contra el destino de toda la cola, incluso si aún falta drenar.
    IF v=0 THEN
        verdict := CASE WHEN m.accepting AND m.generation=0 THEN 'closed' ELSE 'duplicate' END;
    ELSIF v<m.target_revision THEN verdict:='obsolete';
    ELSIF EXISTS (SELECT FROM market_command WHERE market_id=mid AND revision=v AND body<>payload) THEN
        verdict:='conflict';
    ELSIF v=m.target_revision THEN verdict:='duplicate';
    ELSIF m.target_disputed AND NOT resolution THEN verdict:='hold';
    ELSE verdict:='admitted';
    END IF;
    IF verdict IN ('closed','admitted') OR
       (verdict='conflict' AND v=m.target_revision AND NOT m.target_disputed) THEN
        next_gen:=m.generation+1;
        UPDATE market SET generation=next_gen, target_revision=v,
               target_disputed=(verdict='conflict') WHERE id=mid;
    END IF;
    INSERT INTO market_command VALUES
        (mid,req,v,payload,resolution,received,verdict,next_gen,
         CASE WHEN next_gen IS NULL THEN clock_timestamp() END)
        RETURNING * INTO cmd;
    RETURN cmd;
END $$;

-- El permiso compartido se toma después de la wallet y dura hasta el commit.
-- La lectura se hace en otra sentencia, con snapshot nuevo.
CREATE FUNCTION read_market(mid int) RETURNS market LANGUAGE plpgsql VOLATILE AS $$
DECLARE m market%ROWTYPE;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'READ COMMITTED required';
    END IF;
    PERFORM pg_advisory_xact_lock_shared(731,mid);
    SELECT * INTO STRICT m FROM market WHERE id=mid;
    RETURN m;
END $$;

-- Iniciar sin locks de filas. Un finalizador repetido jamás levanta otra pausa.
CREATE FUNCTION finish_change(mid int, gen bigint) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    m market%ROWTYPE;
    cmd market_command%ROWTYPE;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'READ COMMITTED required';
    END IF;
    IF EXISTS (SELECT FROM market_command WHERE market_id=mid AND generation=gen
               AND received_xid=pg_current_xact_id_if_assigned()) THEN
        RAISE EXCEPTION 'commit the intent before draining';
    END IF;
    PERFORM pg_advisory_xact_lock(731,mid);
    SELECT * INTO STRICT m FROM market WHERE id=mid FOR NO KEY UPDATE;
    SELECT * INTO STRICT cmd FROM market_command WHERE market_id=mid AND generation=gen;
    IF gen<=m.applied THEN RETURN cmd.outcome; END IF;
    IF gen<>m.applied+1 THEN RETURN 'pending'; END IF;
    IF cmd.outcome='admitted' THEN
        INSERT INTO settlement_job VALUES(mid,cmd.revision,cmd.body);
    END IF;
    UPDATE market SET accepting=false, revision=cmd.revision,
           disputed=(cmd.outcome='conflict'), applied=gen WHERE id=mid;
    UPDATE market_command SET finished_at=clock_timestamp()
      WHERE market_id=mid AND generation=gen;
    RETURN cmd.outcome;
END $$;
