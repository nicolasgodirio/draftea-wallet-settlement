package main

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"strconv"
	"sync"
	"time"
)

func stress(a []string) {
	tag := a[1]
	per, rate, secs, delay := num(a[2]), num(a[3]), num(a[4]), num(a[5])
	mode := a[6]
	var db []*pgxpool.Pool
	var totalQ int64
	for i := 0; i < 3; i++ {
		c, e := pgxpool.ParseConfig("postgres://postgres@db/?sslmode=disable")
		check(e)
		c.MaxConns = int32(per)
		c.ConnConfig.RuntimeParams["application_name"] = "probe" + tag
		c.ConnConfig.RuntimeParams["commit_delay"] = strconv.Itoa(delay)
		c.ConnConfig.RuntimeParams["commit_siblings"] = "0"
		c.ConnConfig.ConnectTimeout = time.Second
		p, e := pgxpool.NewWithConfig(ctx, c)
		check(e)
		check(p.Ping(ctx))
		db = append(db, p)
		defer p.Close()
	}
	obs := pool(1, 0)
	defer obs.Close()
	var gates [3]lanes
	var wg sync.WaitGroup
	start := time.Now().Add(100 * time.Millisecond)
	n := rate * secs
	var errlog sync.Once
	w := make([]sample, n)
	queue := make([]int64, n)
	if mode == "reset" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			time.Sleep(time.Until(start.Add(time.Duration(secs/2) * time.Second)))
			var count int
			check(obs.QueryRow(ctx, "with victims as materialized (select pid from pg_stat_activity where datname=current_database() and application_name=$1 and pid<>pg_backend_pid() and backend_type='client backend') select count(*) filter (where pg_terminate_backend(pid)) from victims", "probe"+tag).Scan(&count))
			fmt.Println("terminated", count, "for", tag)
		}()
	}
	for j := 0; j < n; j++ {
		due := start.Add(time.Duration(j) * time.Second / time.Duration(rate))
		if j%max(1, rate/2000) == 0 {
			time.Sleep(time.Until(due))
		}
		wg.Add(1)
		go func(j int, due time.Time) {
			defer wg.Done()
			index := j % 3
			if mode == "zone" && j >= n/2 {
				index = j % 2
			}
			wallet := 2 + (j*7919)%25000
			if mode == "control" || mode == "shield" {
				wallet = 3 + (j*7919)%24999
			}
			if (mode == "hot" || mode == "control" || mode == "shield") && j%5 != 0 {
				wallet = 2
			}
			if mode == "warm" && j%5 == 0 {
				wallet = 2 + j/5%4
			}
			t := time.Now()
			cx, cancel := context.WithDeadline(ctx, due.Add(350*time.Millisecond))
			defer cancel()
			if mode == "shield" {
				if !gates[index].enter(cx, wallet) {
					return
				}
				defer gates[index].leave(wallet)
			}
			c, e := db[index].Acquire(cx)
			queue[j] = time.Since(t).Microseconds()
			result := ""
			if e == nil {
				e = c.QueryRow(ctx, "select place($1,1,'infinity',$2,1)", tag+":"+strconv.Itoa(j), wallet).Scan(&result)
				c.Release()
			}
			w[j] = sample{time.Since(due).Microseconds(), t.Sub(due).Microseconds(), e == nil && result == "accepted", time.Since(start)}
			if e != nil {
				errlog.Do(func() { fmt.Println("firstError", tag, e) })
			}
		}(j, due)
	}
	wg.Wait()
	if mode == "control" || mode == "shield" {
		var other []int64
		var hot int
		for j, v := range w {
			if !v.ok {
				continue
			}
			if j%5 == 0 {
				other = append(other, v.lat)
			} else {
				hot++
			}
		}
		fmt.Printf("cohort %s other_ok=%d other_n=%d other_p99=%.3f hot_ok=%d hot_n=%d\n", tag, len(other), n/5, quant(other, 99), hot, 4*n/5)
	}
	conns, created := int32(0), int64(0)
	for _, p := range db {
		s := p.Stat()
		totalQ += s.AcquireDuration().Milliseconds()
		conns += s.TotalConns()
		created += s.NewConnsCount()
	}
	var count int
	check(obs.QueryRow(ctx, "select count(*) from decision where intent like $1 and outcome='accepted'", tag+":%").Scan(&count))
	fmt.Printf("audit %s accepted=%d open=%d created=%d acquire_ms=%d\n", tag, count, conns, created, totalQ)
	for k := 0; k < 2; k++ {
		var lat, lag, wait []int64
		ok, in, late := 0, 0, 0
		lastErr := -1.
		for i := k * n / 2; i < (k+1)*n/2; i++ {
			r := w[i]
			if !r.ok {
				lastErr = float64(i-k*n/2) / float64(rate)
				continue
			}
			ok++
			if r.end <= time.Duration((k+1)*secs/2)*time.Second {
				in++
			}
			if r.lat >= 400000 {
				late++
			}
			lat = append(lat, r.lat)
			lag = append(lag, r.lag)
			wait = append(wait, queue[i])
		}
		fmt.Printf("%s,%s,%d,%d,%d,%d,%d,%d,%d,%.1f,%.3f,%.3f,%.3f,%.3f,%.4f\n", tag, mode, k, per, rate, delay, ok, n/2-ok, late, float64(in)*2/float64(secs), quant(lat, 95), quant(lat, 99), quant(wait, 99), quant(lag, 99), lastErr)
	}
}
