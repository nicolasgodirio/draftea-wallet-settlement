-- Caso acotado a una wallet MXN y un mercado. Importes en centavos.
CREATE TABLE wallet (
    id int PRIMARY KEY,
    available bigint NOT NULL CHECK (available >= 0),
    held bigint NOT NULL CHECK (held >= 0),
    seq bigint NOT NULL
);
CREATE TABLE market (id int PRIMARY KEY, accepting boolean NOT NULL);
CREATE TABLE decision (intent text PRIMARY KEY, stake bigint NOT NULL, outcome text);
CREATE TABLE journal (
    wallet_id int REFERENCES wallet, seq bigint, ref text UNIQUE NOT NULL,
    debit text NOT NULL, credit text NOT NULL, amount bigint NOT NULL CHECK (amount > 0),
    PRIMARY KEY (wallet_id, seq), CHECK (debit <> credit)
);
CREATE TABLE outbox (intent text PRIMARY KEY REFERENCES decision);
INSERT INTO wallet VALUES (1, 10000, 0, 1);
INSERT INTO journal VALUES (1, 1, 'deposit', 'cash', 'available', 10000);
INSERT INTO market VALUES (1,true);

-- key representa la intención completa salvo el importe, que se compara explícitamente.
CREATE FUNCTION place(key text, cents bigint, expires timestamptz)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    prev decision%ROWTYPE;
    verdict text;
    version bigint;
    is_open boolean;
BEGIN
    IF cents IS NULL OR cents <= 0 OR expires IS NULL THEN
        RAISE EXCEPTION 'invalid input';
    END IF;
    INSERT INTO decision(intent,stake) VALUES (key,cents) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
        SELECT * INTO STRICT prev FROM decision WHERE intent=key;
        IF prev.stake <> cents THEN RETURN 'conflict'; END IF;
        RETURN prev.outcome;
    END IF;

    PERFORM 1 FROM wallet WHERE id=1 FOR NO KEY UPDATE;
    SELECT accepting INTO STRICT is_open FROM market WHERE id=1 FOR SHARE;
    IF NOT is_open THEN verdict := 'closed';
    ELSIF clock_timestamp() >= expires THEN verdict := 'expired';
    ELSE
        UPDATE wallet SET available=available-cents, held=held+cents, seq=seq+1
        WHERE id=1 AND available>=cents RETURNING seq INTO version;
        IF FOUND THEN
            INSERT INTO journal VALUES (1,version,key,'available','held',cents);
            INSERT INTO outbox VALUES (key);
            verdict := 'accepted';
        ELSE verdict := 'insufficient';
        END IF;
    END IF;
    UPDATE decision SET outcome=verdict WHERE intent=key;
    RETURN verdict;
END $$;
