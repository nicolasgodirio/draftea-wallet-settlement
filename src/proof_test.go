package proof

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func fixture(t *testing.T) (context.Context, *pgx.Conn, *pgx.Conn, *pgx.Conn) {
	t.Helper()
	dsn := os.Getenv("WALLET_TEST_DSN")
	if dsn == "" {
		t.Fatal("set WALLET_TEST_DSN to a disposable PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	connect := func() *pgx.Conn {
		c, e := pgx.Connect(ctx, dsn)
		check(e)
		t.Cleanup(func() { c.Close(context.Background()) })
		return c
	}
	admin, a, b := connect(), connect(), connect()
	exec := func(c *pgx.Conn, sql string) { t.Helper(); _, e := c.Exec(ctx, sql); check(e) }
	schema := fmt.Sprintf("wallet_proof_%d", time.Now().UnixNano())
	exec(admin, "CREATE SCHEMA "+schema)
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		a.Close(cleanup)
		b.Close(cleanup)
		if _, e := admin.Exec(cleanup, "DROP SCHEMA "+schema+" CASCADE"); e != nil {
			t.Error(e)
		}
	})
	for _, c := range []*pgx.Conn{admin, a, b} {
		exec(c, "SET search_path TO "+schema)
		exec(c, "SET default_transaction_isolation TO 'read committed'")
	}
	exec(admin, Schema)
	return ctx, admin, a, b
}

func TestWallet(t *testing.T) {
	ctx, admin, a, b := fixture(t)
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	exec := func(c *pgx.Conn, sql string) { t.Helper(); _, e := c.Exec(ctx, sql); check(e) }
	expect := func(c *pgx.Conn, sql, want string) {
		t.Helper()
		var got string
		check(c.QueryRow(ctx, sql).Scan(&got))
		if got != want {
			t.Fatalf("%s returned %q, want %q", sql, got, want)
		}
	}
	// Forzar el solapamiento real sin depender de pausas ni del orden de las goroutines.
	race := func(sql, finish, want string) {
		t.Helper()
		done := make(chan error, 1)
		go func() {
			var got string
			e := b.QueryRow(ctx, sql).Scan(&got)
			if e == nil && got != want {
				e = fmt.Errorf("got %q, want %q", got, want)
			}
			done <- e
		}()
		for {
			var blocked bool
			check(admin.QueryRow(ctx, "SELECT $1::int = ANY(pg_blocking_pids($2::int))", a.PgConn().PID(), b.PgConn().PID()).Scan(&blocked))
			if blocked {
				break
			}
			select {
			case err := <-done:
				t.Fatalf("expected lock wait, query ended with %v", err)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			case <-time.After(5 * time.Millisecond):
			}
		}
		exec(a, finish)
		check(<-done)
		t.Logf("observed lock wait, then %s", want)
	}
	const first = "SELECT place('A',8000,'infinity')"
	exec(a, "BEGIN")
	expect(a, first, "accepted")
	// B todavía ve el saldo anterior. La lectura previa no autoriza la reserva.
	expect(b, "SELECT available::text FROM wallet", "10000")
	race("SELECT place('B',8000,'infinity')", "COMMIT", "insufficient")
	expect(b, "SELECT available::text FROM wallet", "2000")
	expect(b, "SELECT place('A',8000,'-infinity')", "accepted")
	expect(b, "SELECT place('A',7000,'infinity')", "conflict")
	t.Log("lost response replayed, changed amount rejected")

	exec(a, "BEGIN")
	expect(a, "SELECT place('C',500,'infinity')", "accepted")
	race("SELECT place('C',500,'infinity')", "ROLLBACK", "accepted")

	exec(a, "BEGIN")
	exec(a, "SELECT id FROM wallet FOR NO KEY UPDATE")
	expect(b, "SELECT count(*)::text FROM (SELECT id FROM wallet FOR NO KEY UPDATE SKIP LOCKED) w", "0")
	exec(a, "COMMIT")
	expect(b, "SELECT id::text FROM wallet FOR NO KEY UPDATE SKIP LOCKED", "1")
	t.Log("busy wallet skipped, then reclaimed")

	exec(a, "BEGIN")
	exec(a, "SELECT id FROM wallet FOR NO KEY UPDATE")
	race("SELECT place('D',500,statement_timestamp()+interval '100 milliseconds')", "SELECT pg_sleep(0.12); COMMIT", "expired")

	// El segundo intento llega antes del commit del primero, con la misma clave.
	const duplicate = "SELECT place('F',500,'infinity')"
	exec(a, "BEGIN")
	expect(a, duplicate, "accepted")
	race(duplicate, "COMMIT", "accepted")
	expect(admin, `SELECT concat_ws(',',available,held,
        (SELECT count(*) FROM journal WHERE ref='F'),
        (SELECT count(*) FROM outbox WHERE intent='F'))
        FROM wallet`, "1000,9000,1,1")
	t.Log("concurrent replay returned accepted with one reservation, journal entry and outbox row")

	expect(a, "SELECT outcome FROM request_change(1,'close',0,'close')", "closed")
	exec(a, "BEGIN")
	expect(a, "SELECT finish_change(1,1)", "closed")
	race("SELECT place('E',500,'infinity')", "COMMIT", "closed")
	expect(b, "SELECT place('F',500,'-infinity')", "accepted")
	expect(admin, `SELECT concat_ws(',',available,held,seq,
        (SELECT count(*) FROM journal),(SELECT count(*) FROM outbox),
        (SELECT sum(CASE WHEN credit='available' THEN amount ELSE -amount END) FROM journal),
        (SELECT sum(amount) FROM journal WHERE credit='held'))
        FROM wallet`, "1000,9000,4,4,3,1000,9000")
	t.Log("ledger and projection match, three committed events")
}
