-- Prueba de apuestas simples MXN a cuota decimal 2. Importes en centavos.
CREATE TABLE wallet (
    id int PRIMARY KEY,
    available bigint NOT NULL CHECK (available >= 0),
    held bigint NOT NULL CHECK (held >= 0),
    seq bigint NOT NULL
);
CREATE TABLE decision (
    intent text PRIMARY KEY, wallet_id int NOT NULL, market_id int NOT NULL,
    stake bigint NOT NULL CHECK(stake>0), outcome text,
    last_rev int NOT NULL DEFAULT 0, payout bigint NOT NULL DEFAULT 0,
    shortfall bigint NOT NULL DEFAULT 0 CHECK(shortfall>=0)
);
CREATE TABLE journal (
    wallet_id int REFERENCES wallet, seq bigint, ref text NOT NULL,
    debit text NOT NULL, credit text NOT NULL, amount bigint NOT NULL CHECK(amount>0),
    revision int NOT NULL DEFAULT 0, line int NOT NULL DEFAULT 1,
    PRIMARY KEY (wallet_id,seq,line), UNIQUE (ref,revision,line), CHECK (debit <> credit)
);
CREATE TABLE outbox (
    intent text REFERENCES decision, revision int NOT NULL DEFAULT 0,
    PRIMARY KEY(intent,revision)
);
CREATE TABLE effects (
    intent text REFERENCES decision, revision int, credited bigint NOT NULL,
    shortfall bigint NOT NULL, PRIMARY KEY(intent,revision)
);
INSERT INTO wallet VALUES (1, 10000, 0, 1);
INSERT INTO journal VALUES (1, 1, 'deposit', 'cash', 'available', 10000,-1);
INSERT INTO market(id) VALUES (1);

CREATE FUNCTION place(key text, cents bigint, expires timestamptz, wid int DEFAULT 1, mid int DEFAULT 1)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    prev decision%ROWTYPE;
    verdict text;
    version bigint;
    m market%ROWTYPE;
BEGIN
    IF cents IS NULL OR cents <= 0 OR expires IS NULL THEN
        RAISE EXCEPTION 'invalid input';
    END IF;
    INSERT INTO decision(intent,wallet_id,market_id,stake) VALUES (key,wid,mid,cents)
        ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
        SELECT * INTO STRICT prev FROM decision WHERE intent=key;
        IF (prev.stake,prev.wallet_id,prev.market_id) IS DISTINCT FROM (cents,wid,mid)
            THEN RETURN 'conflict'; END IF;
        RETURN prev.outcome;
    END IF;
    PERFORM 1 FROM wallet WHERE id=wid FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing wallet'; END IF;
    m:=read_market(mid);
    IF NOT m.accepting OR m.applied<>m.generation THEN verdict := 'closed';
    ELSIF clock_timestamp() >= expires THEN verdict := 'expired';
    ELSE
        UPDATE wallet SET available=available-cents, held=held+cents, seq=seq+1
        WHERE id=wid AND available>=cents RETURNING seq INTO version;
        IF FOUND THEN
            INSERT INTO journal VALUES (wid,version,key,'available','held',cents);
            INSERT INTO outbox VALUES (key);
            verdict := 'accepted';
        ELSE verdict := 'insufficient';
        END IF;
    END IF;
    UPDATE decision SET outcome=verdict WHERE intent=key;
    RETURN verdict;
END $$;

CREATE FUNCTION apply_bet(bid text, v int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    b decision%ROWTYPE;
    w wallet%ROWTYPE;
    m market%ROWTYPE;
    result_body text;
    target bigint;
    delta bigint;
    missing bigint;
    reserve bigint;
BEGIN
    IF v IS NULL OR v<=0 THEN RAISE EXCEPTION 'invalid revision'; END IF;
    -- La identidad y el dueño son inmutables. Releer los importes bajo lock.
    SELECT * INTO STRICT b FROM decision WHERE intent=bid AND outcome='accepted';
    SELECT * INTO STRICT w FROM wallet WHERE id=b.wallet_id FOR NO KEY UPDATE;
    m:=read_market(b.market_id);
    IF m.applied<>m.generation THEN RETURN 'frozen'; END IF;
    IF m.revision<>v THEN RETURN 'obsolete'; END IF;
    IF m.disputed THEN RETURN 'paused'; END IF;
    SELECT * INTO STRICT b FROM decision WHERE intent=bid FOR UPDATE;
    IF b.last_rev>=v THEN RETURN 'duplicate'; END IF;
    SELECT body INTO STRICT result_body FROM settlement_job WHERE market_id=m.id AND revision=v;
    target:=CASE result_body WHEN 'win' THEN 2*b.stake WHEN 'void' THEN b.stake ELSE 0 END;
    reserve:=CASE WHEN b.last_rev=0 THEN b.stake ELSE 0 END;
    -- El faltante se consume antes de acreditar un incremento.
    delta:=target-b.payout;
    IF delta>=0 THEN
        missing:=greatest(0,b.shortfall-delta);
        delta:=greatest(0,delta-b.shortfall);
    ELSE
        missing:=b.shortfall+greatest(0,-delta-w.available);
        delta:=greatest(delta,-w.available);
    END IF;
    IF reserve>0 OR delta<>0 THEN
        UPDATE wallet SET held=held-reserve,available=available+delta,seq=seq+1
          WHERE id=w.id RETURNING seq INTO w.seq;
        IF reserve>0 THEN
            INSERT INTO journal VALUES (w.id,w.seq,bid,'held','house',reserve,v,1);
        END IF;
        IF delta<>0 THEN
            INSERT INTO journal VALUES (w.id,w.seq,bid,
                CASE WHEN delta>0 THEN 'house' ELSE 'available' END,
                CASE WHEN delta>0 THEN 'available' ELSE 'house' END,abs(delta),v,2);
        END IF;
    END IF;
    UPDATE decision SET last_rev=v,payout=target,shortfall=missing WHERE intent=bid;
    INSERT INTO effects VALUES(bid,v,delta,missing);
    INSERT INTO outbox VALUES(bid,v);
    RETURN CASE WHEN b.last_rev=0 THEN 'settled' ELSE 'corrected' END;
END $$;
