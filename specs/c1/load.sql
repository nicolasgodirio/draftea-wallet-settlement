-- Instrumentación de laboratorio. Cada sesión mantiene una operación en vuelo.
CREATE TYPE observation AS (
    worker int, due timestamptz, started timestamptz, checked timestamptz,
    seen pg_snapshot, xid xid8, finished timestamptz, verdict text
);
CREATE UNLOGGED TABLE samples OF observation;
CREATE UNLOGGED TABLE phase (
    notice timestamptz, persisted timestamptz, drained timestamptz,
    finished timestamptz, writer xid8, drained_snapshot pg_snapshot
);

CREATE PROCEDURE load_worker(kind text, slot int, workers int, rate int, t0 timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
    i int:=slot;
    due timestamptz;
    a timestamptz;
    checked timestamptz;
    seen pg_snapshot;
    token xid8;
    outcome text;
    rows_ observation[]:='{}';
BEGIN
    -- 350 ms de calentamiento, 1 s de referencia y 2 s de oferta tras el aviso.
    WHILE i<=rate*335/100 LOOP
        due:=t0 - interval '1.35 seconds'+(i-1)*interval '1 second'/rate;
        IF clock_timestamp()<due THEN PERFORM pg_sleep_until(due); END IF;
        a:=clock_timestamp();
        IF kind='close' THEN outcome:=place(i::text,1,'infinity',slot,1);
        ELSE outcome:=apply_bet(i::text,1); END IF;
        checked:=current_setting('bench.checked')::timestamptz;
        seen:=current_setting('bench.seen')::pg_snapshot;
        token:=pg_current_xact_id();
        COMMIT;
        rows_:=array_append(rows_,ROW(slot,due,a,checked,seen,token,clock_timestamp(),outcome)::observation);
        i:=i+workers;
    END LOOP;
    INSERT INTO samples SELECT * FROM unnest(rows_);
END $$;

CREATE PROCEDURE change_market(kind text, original boolean, t0 timestamptz)
LANGUAGE plpgsql AS $$
DECLARE
    a timestamptz;
    p timestamptz;
    d timestamptz;
    snap pg_snapshot;
    tx xid8;
    cmd market_command%ROWTYPE;
BEGIN
    PERFORM pg_sleep_until(t0);
    a:=clock_timestamp();
    tx:=pg_current_xact_id();
    IF original THEN
        -- El primer exclusivo de la ruta anterior drena FOR SHARE.
        IF kind='close' THEN UPDATE market SET accepting=false WHERE id=1;
        ELSE PERFORM 1 FROM market WHERE id=1 FOR UPDATE; END IF;
        d:=clock_timestamp();
        snap:=pg_current_snapshot();
        IF kind<>'close' THEN
            cmd:=request_change(1,'notice',CASE WHEN kind='dispute' THEN 1 ELSE 2 END,'loss');
            UPDATE market SET revision=target_revision,disputed=target_disputed,applied=generation WHERE id=1;
            UPDATE market_command SET finished_at=clock_timestamp() WHERE request_id='notice';
            IF kind='correction' THEN INSERT INTO settlement_job VALUES(1,2,'loss'); END IF;
        END IF;
    ELSE
        cmd:=request_change(1,'notice',CASE kind WHEN 'close' THEN 0 WHEN 'dispute' THEN 1 ELSE 2 END,
                            CASE WHEN kind='close' THEN 'close' ELSE 'loss' END);
        COMMIT;
        p:=clock_timestamp();
        PERFORM pg_advisory_xact_lock(731,1);
        d:=clock_timestamp();
        snap:=pg_current_snapshot();
        IF cmd.generation IS NULL OR finish_change(1,cmd.generation)<>cmd.outcome THEN
            RAISE EXCEPTION 'transition missing';
        END IF;
    END IF;
    COMMIT;
    INSERT INTO phase VALUES(a,p,d,clock_timestamp(),tx,snap);
END $$;

CREATE VIEW measurement AS
WITH classified AS (
    SELECT s.*,p.*,verdict IN ('accepted','settled') AS ok,
           finished_at<notice AND finished_at>=notice-interval '1s' AS before_notice
    FROM (SELECT worker,due,started,checked,seen,xid,finished AS finished_at,verdict FROM samples) s
    CROSS JOIN phase p
), measured AS (
    SELECT *, min(started) FILTER (WHERE NOT ok) OVER () AS first_rejection FROM classified
)
SELECT
    round(extract(epoch FROM max(persisted-notice))*1000,3) AS persist_ms,
    round(extract(epoch FROM max(drained-coalesce(persisted,notice)))*1000,3) AS drain_ms,
    round(extract(epoch FROM max(finished-drained))*1000,3) AS finish_ms,
    round(extract(epoch FROM max(finished-notice))*1000,3) AS total_ms,
    count(*) AS offered, count(*) FILTER(WHERE before_notice AND ok) AS pre_tps,
    round(percentile_disc(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at-due)*1000)
        FILTER(WHERE before_notice AND ok),3) AS p95_ms,
    round(percentile_disc(0.99) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at-due)*1000)
        FILTER(WHERE before_notice AND ok),3) AS p99_ms,
    count(*) FILTER(WHERE ok AND started>=notice) AS new_ok,
    count(*) FILTER(WHERE ok AND checked>=notice) AS checks_ok,
    count(*) FILTER(WHERE ok AND finished_at>=notice) AS returned_after_notice,
    count(*) FILTER(WHERE ok AND pg_visible_in_snapshot(writer,seen)) AS old_visible,
    count(*) FILTER(WHERE ok AND checked>=persisted) AS old_after_persist,
    count(*) FILTER(WHERE ok AND NOT pg_visible_in_snapshot(xid,drained_snapshot)) AS old_after_drain,
    count(*) FILTER(WHERE ok AND started>=finished) AS old_after_finish,
    count(*) FILTER(WHERE NOT ok AND started>=finished) AS rejected_after_finish,
    count(*) FILTER(WHERE started>first_rejection) AS after_first_reject,
    count(DISTINCT worker) FILTER(WHERE started>=first_rejection+interval '1 second') AS active_after_1s,
    count(*) FILTER(WHERE ok) AS successes
FROM measured;
