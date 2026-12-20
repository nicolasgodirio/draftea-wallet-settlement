-- Solo en una base de laboratorio vacía y exclusiva. Ejecutar con autocommit
-- psql -X -v ON_ERROR_STOP=1 -f capacidad.sql
-- El esquema queda disponible para inspección. No es una migración de producción.
CREATE SCHEMA sizing;
SET search_path = sizing, pg_catalog;
CREATE TABLE wallet (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, currency char(3) NOT NULL,
 available bigint NOT NULL CHECK (available >= 0), held bigint NOT NULL CHECK (held >= 0),
 withdrawals bigint NOT NULL, seq bigint NOT NULL, UNIQUE(owner_id,currency)
) WITH (fillfactor=75);
CREATE TABLE account (id uuid, currency char(3), wallet_id uuid, kind text,
 PRIMARY KEY(id,currency));
CREATE TABLE market (id uuid PRIMARY KEY, accepting boolean);
CREATE TABLE command (
 owner_id uuid, op smallint, intent uuid, terms jsonb, response jsonb, created_at timestamptz,
 PRIMARY KEY(owner_id,op,intent)
) WITH (fillfactor=80);
CREATE TABLE bet (
 id uuid PRIMARY KEY, wallet_id uuid, market_id uuid, selection uuid, stake bigint,
 odds numeric(12,6), quote uuid, expires timestamptz, decided timestamptz,
 revision int, payout bigint
) WITH (fillfactor=80);
CREATE INDEX bet_market ON bet(market_id,id);
CREATE TABLE journal (
 id uuid, currency char(3), wallet_id uuid, seq bigint, reason text, ref uuid,
 revision int, created_at timestamptz, PRIMARY KEY(id,currency), UNIQUE(wallet_id,seq)
);
CREATE TABLE transfer (
 journal_id uuid, currency char(3), line smallint, debit uuid, credit uuid,
 amount bigint CHECK (amount>0), PRIMARY KEY(journal_id,currency,line),
 FOREIGN KEY(journal_id,currency) REFERENCES journal,
 FOREIGN KEY(debit,currency) REFERENCES account, FOREIGN KEY(credit,currency) REFERENCES account
);
CREATE TABLE settlement (
 bet_id uuid, revision int, old_target bigint, target bigint, credited bigint, recovered bigint,
 shortfall_delta bigint, journal_id uuid, created_at timestamptz, PRIMARY KEY(bet_id,revision)
);
CREATE TABLE outbox (
 id uuid PRIMARY KEY, kind text, version smallint, aggregate_id uuid, seq bigint, cause uuid,
 payload jsonb, created_at timestamptz, sent_at timestamptz
);
CREATE INDEX outbox_pending ON outbox(created_at,id) WHERE sent_at IS NULL;
-- Datos de entrada y marcas de medición fuera de las relaciones medidas.
CREATE UNLOGGED TABLE fixture AS
 SELECT i, gen_random_uuid() w, gen_random_uuid() u, gen_random_uuid() cash,
 gen_random_uuid() reserved, gen_random_uuid() withdrawal FROM generate_series(1,25000) i;
CREATE UNIQUE INDEX fixture_id ON fixture(i);
INSERT INTO wallet SELECT w,u,'MXN',100000,0,0,0 FROM fixture;
INSERT INTO account SELECT cash,'MXN',w,'available' FROM fixture
 UNION ALL SELECT reserved,'MXN',w,'held' FROM fixture
 UNION ALL SELECT withdrawal,'MXN',w,'withdrawals' FROM fixture;
INSERT INTO account VALUES ('00000000-0000-0000-0000-000000000001','MXN',null,'house');
INSERT INTO market VALUES ('00000000-0000-0000-0000-000000000002',true);
CREATE UNLOGGED TABLE mark (phase int, pos pg_lsn);
CREATE PROCEDURE sample(p int) LANGUAGE plpgsql AS $$
DECLARE
 f fixture%ROWTYPE; j uuid; b uuid; q uuid; v bigint; a bigint; r bigint; paid bigint;
 m uuid := '00000000-0000-0000-0000-000000000002';
 house uuid := '00000000-0000-0000-0000-000000000001';
BEGIN
 <<sample_loop>>
 FOR i IN 1..50000 LOOP
   SELECT * INTO STRICT f FROM fixture WHERE fixture.i=1+mod((sample_loop.i-1)*7919,25000);
   j:=gen_random_uuid();
   IF p=1 THEN
     b:=md5(i::text)::uuid; q:=gen_random_uuid();
     INSERT INTO command VALUES(f.u,1,b,jsonb_build_object('stake',10000,'quote',q,'market',m,'currency','MXN'),NULL,now());
     PERFORM 1 FROM wallet WHERE id=f.w FOR NO KEY UPDATE;
     PERFORM 1 FROM market WHERE id=m FOR SHARE;
     UPDATE wallet SET available=available-10000,held=held+10000,seq=seq+1
       WHERE id=f.w AND available>=10000 RETURNING seq,available,held INTO STRICT v,a,r;
     INSERT INTO bet VALUES(b,f.w,m,gen_random_uuid(),10000,2,q,now()+interval '2 seconds',clock_timestamp(),0,0);
     INSERT INTO journal VALUES(j,'MXN',f.w,v,'placed',b,0,now());
     INSERT INTO transfer VALUES(j,'MXN',1,f.cash,f.reserved,10000);
     UPDATE command SET response=jsonb_build_object('bet',b,'status','accepted') WHERE owner_id=f.u AND op=1 AND intent=b;
   ELSE
     b:=md5(i::text)::uuid;
     paid:=CASE WHEN mod(i,20)<8 THEN 20000 WHEN mod(i,20)=8 THEN 10000 ELSE 0 END;
     PERFORM 1 FROM wallet WHERE id=f.w FOR NO KEY UPDATE;
     PERFORM 1 FROM market WHERE id=m FOR SHARE;
     UPDATE bet SET revision=1,payout=paid WHERE id=b AND wallet_id=f.w AND revision=0;
     IF NOT FOUND THEN RAISE EXCEPTION 'missing bet'; END IF;
     UPDATE wallet SET available=available+paid,held=held-10000,seq=seq+1
       WHERE id=f.w RETURNING seq,available,held INTO STRICT v,a,r;
     INSERT INTO journal VALUES(j,'MXN',f.w,v,'settled',b,1,now());
     INSERT INTO settlement VALUES(b,1,0,paid,paid,0,0,j,now());
     INSERT INTO transfer VALUES(j,'MXN',1,f.reserved,CASE WHEN paid=0 THEN house ELSE f.cash END,10000);
     IF paid=20000 THEN INSERT INTO transfer VALUES(j,'MXN',2,house,f.cash,10000); END IF;
   END IF;
   INSERT INTO outbox VALUES
    (gen_random_uuid(),'balance.changed',1,f.w,v,j,jsonb_build_object('wallet',f.w,'currency','MXN','available',a,'held',r,'journal',j),now(),NULL),
    (gen_random_uuid(),CASE WHEN p=1 THEN 'bet.placed' ELSE 'bet.settled' END,1,b,p,j,
     jsonb_build_object('market',m,'wallet',f.w,'bet',b,'stake',10000,'odds',2,'payout',paid),now(),NULL);
   COMMIT;
 END LOOP;
END $$;
ANALYZE fixture;
INSERT INTO mark VALUES(0,pg_current_wal_insert_lsn());
CALL sample(1);
INSERT INTO mark VALUES(1,pg_current_wal_insert_lsn());
UPDATE market SET accepting=false;
CALL sample(2);
INSERT INTO mark VALUES(2,pg_current_wal_insert_lsn());
SELECT phase,round((pos-lag(pos) OVER (ORDER BY phase))/50000,1) AS wal_bytes_per_action FROM mark ORDER BY phase;
SELECT pg_stat_force_next_flush();
SELECT relname,pg_table_size(relid) AS table_bytes,pg_indexes_size(relid) AS index_bytes,
 n_tup_ins,n_tup_upd,n_tup_hot_upd FROM pg_stat_user_tables
 WHERE schemaname='sizing' AND relname NOT IN ('fixture','mark','market') ORDER BY relname;
SELECT count(*) AS wallets, sum(held) AS remaining_held, sum(seq) AS operations FROM wallet;
UPDATE outbox SET sent_at=clock_timestamp();
INSERT INTO mark VALUES(3,pg_current_wal_insert_lsn());
SELECT round((max(pos)-min(pos))/200000,1) AS wal_per_ack FROM mark WHERE phase>=2;
SELECT pg_table_size('outbox') AS sent_table_bytes,pg_indexes_size('outbox') AS sent_index_bytes;
