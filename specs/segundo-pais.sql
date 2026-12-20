-- Ensayo aislado para PostgreSQL 16. Solo usa tablas temporales.
-- Ejecutar en una conexión nueva con psql -X -v ON_ERROR_STOP=1 -f segundo-pais.sql
BEGIN;
SET LOCAL search_path = pg_temp, pg_catalog;
CREATE TEMP TABLE currency (
    code text PRIMARY KEY,
    minor_units smallint NOT NULL CHECK (minor_units >= 0)
);
CREATE TEMP TABLE book (
    id smallint PRIMARY KEY,
    country_code text NOT NULL,
    currency_code text NOT NULL REFERENCES currency(code),
    UNIQUE (country_code, currency_code)
);
CREATE TEMP TABLE payout_rule (
    book_id smallint REFERENCES book,
    version int,
    rounding_mode text NOT NULL,
    PRIMARY KEY (book_id, version)
);
CREATE TEMP TABLE wallet (
    id bigint PRIMARY KEY,
    user_id bigint NOT NULL,
    book_id smallint NOT NULL REFERENCES book,
    available bigint NOT NULL CHECK (available >= 0),
    seq bigint NOT NULL,
    UNIQUE (user_id, book_id),
    UNIQUE (id, book_id)
);
CREATE TEMP TABLE account (
    id bigint,
    book_id smallint REFERENCES book,
    wallet_id bigint,
    kind text NOT NULL,
    PRIMARY KEY (id, book_id),
    FOREIGN KEY (wallet_id, book_id) REFERENCES wallet(id, book_id)
);
CREATE TEMP TABLE journal (
    id bigint,
    book_id smallint,
    wallet_id bigint NOT NULL,
    seq bigint NOT NULL,
    PRIMARY KEY (id, book_id),
    UNIQUE (wallet_id, seq),
    FOREIGN KEY (wallet_id, book_id) REFERENCES wallet(id, book_id)
);
CREATE TEMP TABLE transfer (
    journal_id bigint,
    book_id smallint,
    line int,
    debit bigint NOT NULL,
    credit bigint NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    PRIMARY KEY (journal_id, book_id, line),
    FOREIGN KEY (journal_id, book_id) REFERENCES journal(id, book_id),
    FOREIGN KEY (debit, book_id) REFERENCES account(id, book_id),
    FOREIGN KEY (credit, book_id) REFERENCES account(id, book_id),
    CHECK (debit <> credit)
);
CREATE TEMP TABLE bet (
    id bigint PRIMARY KEY,
    market_id bigint NOT NULL,
    wallet_id bigint NOT NULL,
    book_id smallint NOT NULL,
    rule_version int NOT NULL,
    stake bigint NOT NULL CHECK (stake > 0),
    odds numeric NOT NULL CHECK (odds > 0),
    FOREIGN KEY (wallet_id, book_id) REFERENCES wallet(id, book_id),
    FOREIGN KEY (book_id, rule_version) REFERENCES payout_rule(book_id, version)
);
CREATE TEMP TABLE command (
    user_id bigint,
    op text,
    intent text,
    wallet_id bigint NOT NULL,
    book_id smallint NOT NULL,
    PRIMARY KEY (user_id, op, intent),
    FOREIGN KEY (wallet_id, book_id) REFERENCES wallet(id, book_id)
);

-- ZZ y TST son ejemplos ficticios. El libro 3 prueba moneda compartida.
INSERT INTO currency VALUES ('MXN',2), ('TST',0);
INSERT INTO book VALUES (1,'MX','MXN'), (2,'ZZ','TST'), (3,'ZZ','MXN');
INSERT INTO payout_rule VALUES (1,1,'half_up'), (2,1,'half_up');
INSERT INTO wallet VALUES (11,7,1,150,1), (12,7,2,150,1), (13,7,3,0,0);
INSERT INTO account VALUES (101,1,NULL,'cash'), (102,1,11,'available'),
    (201,2,NULL,'cash'), (202,2,12,'available'), (301,3,NULL,'cash');
INSERT INTO journal VALUES (51,1,11,1), (52,2,12,1);
INSERT INTO transfer VALUES (51,1,1,101,102,150), (52,2,1,201,202,150);
INSERT INTO command VALUES (7,'place','k1',11,1);
INSERT INTO bet VALUES (81,9,11,1,1,101,1.50), (82,9,12,2,1,101,1.50);
-- Las apuestas anteriores deben seguir usando la política 1.
INSERT INTO payout_rule VALUES (1,2,'down');

DO $$
BEGIN
    BEGIN
        INSERT INTO wallet VALUES (14,7,1,0,0);
        RAISE EXCEPTION 'wallet duplicada';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO transfer VALUES (51,1,2,201,102,10);
        RAISE EXCEPTION 'se mezclaron monedas';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO transfer VALUES (51,1,2,301,102,10);
        RAISE EXCEPTION 'se mezclaron países con la misma moneda';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO journal VALUES (53,2,11,2);
        RAISE EXCEPTION 'asiento con wallet de otro libro';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO bet VALUES (83,9,11,2,1,101,1.50);
        RAISE EXCEPTION 'apuesta con wallet de otro libro';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO bet VALUES (83,9,12,2,2,101,1.50);
        RAISE EXCEPTION 'regla de pago de otro libro';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO command VALUES (7,'place','k1',12,2);
        RAISE EXCEPTION 'cambiar el libro permitió repetir la intención';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    IF (SELECT count(*) FROM wallet WHERE user_id=7) <> 3
       OR (SELECT count(*) FROM transfer) <> 2
       OR (SELECT count(*) FROM bet JOIN payout_rule r ON (r.book_id,r.version)=(bet.book_id,bet.rule_version)
           WHERE market_id=9 AND r.rounding_mode='half_up' AND round(stake*odds)=152) <> 2 THEN
        RAISE EXCEPTION 'datos válidos o política histórica incorrectos';
    END IF;
END $$;

SELECT b.country_code, c.code, w.seq, w.available AS minor_amount,
       w.available / power(10::numeric,c.minor_units) AS major_amount
FROM wallet w JOIN book b ON b.id=w.book_id JOIN currency c ON c.code=b.currency_code
ORDER BY w.id;
ROLLBACK;
