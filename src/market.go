// Package proof reúne las dos fases de control de mercado de la prueba.
package proof

import (
	"context"
	_ "embed"
	"errors"

	"github.com/jackc/pgx/v5"
)

//go:embed market.sql
var marketSQL string

//go:embed proof.sql
var proofSQL string

var Schema = marketSQL + "\n" + proofSQL

// Una conexión exclusiva y ociosa. Cada sentencia confirma antes de devolver el control.
func idle(c *pgx.Conn) error {
	if c.PgConn().TxStatus() != 'I' {
		return errors.New("market control requires autocommit")
	}
	return nil
}

type Change struct {
	Market     int
	Request    string
	Revision   int
	Body       string
	Resolution bool
}

type Ticket struct {
	Market     int
	Generation int64 // cero si la recepción solo registró evidencia
	Outcome    string
}

func Submit(ctx context.Context, c *pgx.Conn, change Change) (Ticket, error) {
	if err := idle(c); err != nil {
		return Ticket{}, err
	}
	t := Ticket{Market: change.Market}
	err := c.QueryRow(ctx, `SELECT coalesce(generation,0), outcome
        FROM request_change($1,$2,$3,$4,$5)`, change.Market, change.Request,
		change.Revision, change.Body, change.Resolution).Scan(&t.Generation, &t.Outcome)
	if err != nil {
		return Ticket{}, err
	}
	return t, nil
}

func Finish(ctx context.Context, c *pgx.Conn, market int, generation int64) (string, error) {
	if err := idle(c); err != nil {
		return "", err
	}
	var outcome string
	err := c.QueryRow(ctx, "SELECT finish_change($1,$2)", market, generation).Scan(&outcome)
	return outcome, err
}

// RecoverPending procesa una generación por mercado y pasada. Obtener la lista
// sin mantener un cursor o bloqueo al solicitar el exclusivo. Es seguro repetir.
func RecoverPending(ctx context.Context, c *pgx.Conn) (int, error) {
	if err := idle(c); err != nil {
		return 0, err
	}
	rows, err := c.Query(ctx, "SELECT market_id,generation FROM pending_transition ORDER BY market_id")
	if err != nil {
		return 0, err
	}
	type item struct {
		Market     int
		Generation int64
	}
	pending, err := pgx.CollectRows(rows, pgx.RowToStructByPos[item])
	if err != nil {
		return 0, err
	}
	var failures []error
	completed := 0
	for _, p := range pending {
		if _, err := Finish(ctx, c, p.Market, p.Generation); err != nil {
			failures = append(failures, err)
			if ctx.Err() != nil || c.IsClosed() {
				break
			}
			continue
		}
		completed++
	}
	return completed, errors.Join(failures...)
}
