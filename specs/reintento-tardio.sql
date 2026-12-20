-- Solo PostgreSQL 16 desechable. El administrador crea dos roles temporales
-- en esta transacción. No instalar la prueba ni su reloj en producción.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
CREATE ROLE replay_owner NOLOGIN;
CREATE ROLE replay_app NOLOGIN;
CREATE SCHEMA replay_test AUTHORIZATION replay_owner;
SET LOCAL ROLE replay_owner;
SET LOCAL search_path = replay_test, pg_temp;
CREATE TABLE test_clock (at_time timestamptz NOT NULL);
INSERT INTO test_clock VALUES ('2026-01-01 12:00Z');
CREATE TABLE wallet (
  id int PRIMARY KEY, owner_id int NOT NULL, available bigint NOT NULL CHECK (available>=0),
  reserved bigint NOT NULL, seq bigint NOT NULL
);
INSERT INTO wallet VALUES (1,7,10000,0,0),(2,8,10000,0,0);
CREATE TABLE command (
  actor int, operation text, intent uuid, wallet_id int NOT NULL, amount bigint NOT NULL,
  outcome text, PRIMARY KEY(actor,operation,intent)
) PARTITION BY RANGE (intent);
CREATE TABLE cmd_day PARTITION OF command FOR VALUES FROM
  ('019b76da-a800-0000-0000-000000000000') TO ('019b7c01-0400-0000-0000-000000000000');
-- Sin unicidad adicional sobre la intención en estas dos tablas.
CREATE TABLE journal (intent uuid, amount bigint);
CREATE TABLE outbox (intent uuid);

-- Caso reducido de reserva de apuesta. El adaptador ya autenticó al actor.
-- La prueba omite el resto de los términos, el mercado y la autorización de cuota.
CREATE FUNCTION reserve(actor_id int, wid int, k uuid, cents bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, replay_test, pg_temp AS $$
DECLARE
  raw bytea := uuid_send(k);
  ms bigint := 0;
  created_at timestamptz;
  current_ts timestamptz;
  old command%ROWTYPE;
  result text;
BEGIN
  IF k IS NULL OR get_byte(raw,6)>>4 <> 7 OR get_byte(raw,8)>>6 <> 2
     OR cents IS NULL OR cents<=0 THEN RETURN 'invalid'; END IF;
  FOR i IN 0..5 LOOP ms := ms*256 + get_byte(raw,i); END LOOP;
  created_at := to_timestamp(ms/1000.0);
  SELECT at_time INTO STRICT current_ts FROM test_clock;
  IF NOT EXISTS (SELECT FROM wallet WHERE id=wid AND owner_id=actor_id)
    THEN RETURN 'denied'; END IF;
  IF created_at>current_ts+interval '60 seconds' THEN RETURN 'invalid'; END IF;
  IF current_ts>=created_at+interval '168 hours' THEN RETURN 'expired'; END IF;

  IF current_ts<=created_at+interval '5 minutes' THEN
    INSERT INTO command(actor,operation,intent,wallet_id,amount)
      VALUES(actor_id,'place',k,wid,cents) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      UPDATE wallet SET available=available-cents,reserved=reserved+cents,seq=seq+1
        WHERE id=wid AND owner_id=actor_id AND available>=cents;
      IF FOUND THEN
        INSERT INTO journal VALUES(k,cents);
        INSERT INTO outbox VALUES(k);
        result := 'accepted';
      ELSE result := 'insufficient'; END IF;
      UPDATE command SET outcome=result WHERE actor=actor_id AND operation='place' AND intent=k;
      RETURN result;
    END IF;
  END IF;

  SELECT * INTO old FROM command WHERE actor=actor_id AND operation='place' AND intent=k;
  IF NOT FOUND THEN RETURN 'reconcile'; END IF;
  IF (old.wallet_id,old.amount) IS DISTINCT FROM (wid,cents) THEN RETURN 'conflict'; END IF;
  RETURN old.outcome;
END $$;
REVOKE ALL ON FUNCTION reserve(int,int,uuid,bigint) FROM PUBLIC;
GRANT USAGE ON SCHEMA replay_test TO replay_app;
GRANT EXECUTE ON FUNCTION reserve(int,int,uuid,bigint) TO replay_app;

SET LOCAL ROLE replay_app;
DO $$
DECLARE k uuid := '019b796d-d600-7000-8000-000000000001';
BEGIN
  BEGIN
    UPDATE wallet SET available=0;
    RAISE EXCEPTION 'direct write allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF reserve(7,2,k,1000) IS DISTINCT FROM 'denied' THEN RAISE EXCEPTION 'foreign wallet'; END IF;
  IF reserve(7,1,NULL,1000) IS DISTINCT FROM 'invalid' THEN RAISE EXCEPTION 'missing key'; END IF;
  IF reserve(7,1,'019b796d-d600-4000-8000-000000000001',1000) IS DISTINCT FROM 'invalid'
    THEN RAISE EXCEPTION 'wrong version'; END IF;
  IF reserve(7,1,'019b796e-c448-7000-8000-000000000001',1000) IS DISTINCT FROM 'invalid'
    THEN RAISE EXCEPTION 'future key'; END IF;
  IF reserve(7,1,'019b7969-3e38-7000-8000-000000000001',1000) IS DISTINCT FROM 'reconcile'
    THEN RAISE EXCEPTION 'late first use'; END IF;
  IF reserve(7,1,k,1000) IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'first use'; END IF;
  IF reserve(7,1,k,1000) IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'replay'; END IF;
  IF reserve(7,1,k,1500) IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'changed amount'; END IF;
  IF reserve(7,1,'019b796d-d600-7000-8000-000000000002',9500) IS DISTINCT FROM 'insufficient'
    THEN RAISE EXCEPTION 'business rejection'; END IF;
END $$;

SET LOCAL ROLE replay_owner;
UPDATE test_clock SET at_time='2026-01-08 11:59:59.999Z';
SET LOCAL ROLE replay_app;
DO $$
BEGIN
  IF reserve(7,1,'019b796d-d600-7000-8000-000000000001',1000) IS DISTINCT FROM 'accepted'
    THEN RAISE EXCEPTION 'lost response'; END IF;
  IF reserve(7,1,'019b796d-d600-7000-8000-000000000002',9500) IS DISTINCT FROM 'insufficient'
    THEN RAISE EXCEPTION 'lost rejection'; END IF;
END $$;
SET LOCAL ROLE replay_owner;
UPDATE test_clock SET at_time='2026-01-08 12:00Z';
DO $$
BEGIN
  IF reserve(7,1,'019b796d-d600-7000-8000-000000000001',1000) IS DISTINCT FROM 'expired'
    THEN RAISE EXCEPTION 'exact expiry'; END IF;
END $$;
UPDATE test_clock SET at_time='2026-02-10 12:00Z';
-- El archivo simulado es una partición separada, inaccesible por la ruta de reserva.
ALTER TABLE command DETACH PARTITION cmd_day;
SET LOCAL ROLE replay_app;
DO $$
BEGIN
  FOR i IN 1..100 LOOP
    IF reserve(7,1,'019b796d-d600-7000-8000-000000000001',1000) IS DISTINCT FROM 'expired'
      THEN RAISE EXCEPTION 'late replay'; END IF;
  END LOOP;
END $$;
SET LOCAL ROLE replay_owner;
-- Aun con reloj simulado atrasado y clave aparentemente reciente, falta la partición.
UPDATE test_clock SET at_time='2026-01-01 12:00Z';
DO $$
BEGIN
  BEGIN
    PERFORM reserve(7,1,'019b796d-d600-7000-8000-000000000001',1000);
    RAISE EXCEPTION 'reopened retired day';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT count(*) FROM command)<>0 OR (SELECT count(*) FROM cmd_day)<>2
    OR (SELECT count(*) FROM journal)<>1 OR (SELECT count(*) FROM outbox)<>1
    OR NOT EXISTS (SELECT FROM wallet WHERE id=1 AND (available,reserved,seq)=(9000,1000,1))
    OR NOT EXISTS (SELECT FROM wallet WHERE id=2 AND (available,reserved,seq)=(10000,0,0))
    THEN RAISE EXCEPTION 'incorrect final state'; END IF;
END $$;
SELECT available,reserved,seq,(SELECT count(*) FROM journal) AS entries,
  (SELECT count(*) FROM outbox) AS events FROM wallet WHERE id=1;
ROLLBACK;
