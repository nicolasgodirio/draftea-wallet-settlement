package proof

import (
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestMarketRecovery(t *testing.T) {
	ctx, admin, a, b := fixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	want := func(sql, expected string) {
		t.Helper()
		var got string
		check(admin.QueryRow(ctx, sql).Scan(&got))
		if got != expected {
			t.Fatalf("%s got %q, want %q", sql, got, expected)
		}
	}
	send := func(req string, rev int, body string, official bool, expected string) Ticket {
		t.Helper()
		ticket, err := Submit(ctx, a, Change{1, req, rev, body, official})
		check(err)
		if ticket.Outcome != expected {
			t.Fatalf("got %+v for %s", ticket, req)
		}
		return ticket
	}
	recoverOne := func() {
		t.Helper()
		n, err := RecoverPending(ctx, b)
		check(err)
		if n != 1 {
			t.Fatalf("pending count %d", n)
		}
	}
	want("SELECT place('bet',10000,'infinity')", "accepted")
	first := send("v1", 1, "win", false, "admitted")
	// Se pierde la respuesta. Debe recuperarse la misma generación.
	if again := send("v1", 1, "win", false, "admitted"); again != first {
		t.Fatal(again)
	}
	if _, err := Submit(ctx, b, Change{1, "v1", 1, "loss", false}); err == nil {
		t.Fatal("request ID reused")
	}
	want("SELECT place('new',1,'infinity')", "closed")
	want("SELECT place('bet',10000,'-infinity')", "accepted")
	recoverOne()
	want("SELECT apply_bet('bet',1)", "settled")
	want("SELECT apply_bet('bet',1)", "duplicate")
	want("SELECT concat_ws(',',available,held,seq) FROM wallet", "20000,0,3")

	// Simular un retiro ya confirmado. No se prueba el ciclo del proveedor.
	_, err := admin.Exec(ctx, `UPDATE wallet SET available=available-15000,seq=seq+1;
        INSERT INTO journal VALUES(1,4,'withdrawal','available','cash',15000,-1);`)
	check(err)
	send("v2", 2, "loss", false, "admitted")
	want("SELECT apply_bet('bet',1)", "frozen")
	recoverOne()
	want("SELECT apply_bet('bet',1)", "obsolete")
	want("SELECT apply_bet('bet',2)", "corrected")
	want("SELECT concat_ws(',',available,held,shortfall) FROM wallet,decision WHERE intent='bet'", "0,0,15000")

	// Una corrección y otra entrega contradictoria se encolan antes de terminar.
	v3 := send("v3", 3, "void", false, "admitted")
	dispute := send("conflict", 3, "win", false, "conflict")
	if outcome, e := Finish(ctx, a, 1, dispute.Generation); e != nil || outcome != "pending" {
		t.Fatal(outcome, e)
	}
	recoverOne()
	want("SELECT count(*)::text FROM active_job", "0")
	want("SELECT apply_bet('bet',3)", "frozen")
	if got, e := Finish(ctx, b, 1, v3.Generation); e != nil || got != "admitted" {
		t.Fatal(got, e)
	}
	want("SELECT apply_bet('bet',3)", "frozen")
	// Dos finalizadores concurrentes, una publicación.
	done := make(chan error, 2)
	for _, conn := range []*pgx.Conn{a, b} {
		go func(c *pgx.Conn) { _, e := Finish(ctx, c, 1, dispute.Generation); done <- e }(conn)
	}
	check(<-done)
	check(<-done)
	want("SELECT apply_bet('bet',3)", "paused")
	send("again", 3, "void", false, "conflict")
	send("late", 1, "loss", false, "obsolete")
	send("hold", 4, "win", false, "hold")
	send("official", 4, "win", true, "admitted")
	recoverOne()
	// Un rollback no consume el efecto y una repetición no lo duplica.
	_, err = admin.Exec(ctx, "BEGIN; SELECT apply_bet('bet',4); ROLLBACK")
	check(err)
	want("SELECT apply_bet('bet',4)", "corrected")
	want("SELECT apply_bet('bet',4)", "duplicate")
	send("same", 5, "win", false, "admitted")
	recoverOne()
	want("SELECT apply_bet('bet',5)", "corrected")
	want(`SELECT concat_ws(',',available,held,seq,shortfall,
        (SELECT sum(CASE WHEN credit='available' THEN amount WHEN debit='available' THEN -amount ELSE 0 END) FROM journal),
        (SELECT sum(CASE WHEN credit='held' THEN amount WHEN debit='held' THEN -amount ELSE 0 END) FROM journal),
        (SELECT count(*) FROM effects),(SELECT count(*) FROM outbox),(SELECT count(*) FROM active_job))
        FROM wallet,decision WHERE intent='bet'`, "5000,0,6,0,5000,0,4,5,1")
	if n, e := RecoverPending(ctx, a); e != nil || n != 0 {
		t.Fatal(n, e)
	}
}

func TestSeparateTransactions(t *testing.T) {
	ctx, c, _, _ := fixture(t)
	if _, e := c.Exec(ctx, "BEGIN"); e != nil {
		t.Fatal(e)
	}
	if _, e := Submit(ctx, c, Change{1, "bad", 0, "close", false}); e == nil {
		t.Fatal("caller transaction accepted")
	}
	if _, e := c.Exec(ctx, "SELECT request_change(1,'c',0,'close')"); e != nil {
		t.Fatal(e)
	}
	if _, e := c.Exec(ctx, "SELECT finish_change(1,1)"); e == nil {
		t.Fatal("drain before commit")
	}
	if _, e := c.Exec(ctx, "ROLLBACK; BEGIN ISOLATION LEVEL REPEATABLE READ"); e != nil {
		t.Fatal(e)
	}
	if _, e := c.Exec(ctx, "SELECT place('x',1,'infinity')"); e == nil {
		t.Fatal("stale snapshot allowed")
	}
	if _, e := c.Exec(ctx, "ROLLBACK"); e != nil {
		t.Fatal(e)
	}
}

func TestConcurrentEvidence(t *testing.T) {
	ctx, db, a, b := fixture(t)
	type receipt struct {
		t   Ticket
		err error
	}
	done := make(chan receipt, 2)
	submit := func(c *pgx.Conn, body string) {
		ticket, err := Submit(ctx, c, Change{1, body, 1, body, false})
		done <- receipt{ticket, err}
	}
	go submit(a, "win")
	go submit(b, "loss")
	outcomes := map[int64]string{}
	for i := 0; i < 2; i++ {
		r := <-done
		if r.err != nil {
			t.Fatal(r.err)
		}
		outcomes[r.t.Generation] = r.t.Outcome
	}
	if outcomes[1] != "admitted" || outcomes[2] != "conflict" {
		t.Fatal(outcomes)
	}
	for i := 0; i < 2; i++ {
		if n, e := RecoverPending(ctx, db); e != nil || n != 1 {
			t.Fatal(n, e)
		}
		var visible bool
		if err := db.QueryRow(ctx, "SELECT EXISTS(SELECT FROM active_job)").Scan(&visible); err != nil || visible {
			t.Fatal("conflicting work became visible", err)
		}
	}
	var disputed bool
	if err := db.QueryRow(ctx, "SELECT disputed FROM market").Scan(&disputed); err != nil || !disputed {
		t.Fatal("expected dispute", err)
	}
}
