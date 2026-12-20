package main

import (
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

func take(d *pgxpool.Pool, n int) [][2]int {
	rows, e := d.Query(ctx, "select * from take($1)", n)
	check(e)
	defer rows.Close()
	var list [][2]int
	for rows.Next() {
		var id, g int
		check(rows.Scan(&id, &g))
		list = append(list, [2]int{id, g})
	}
	check(rows.Err())
	return list
}
func one(d *pgxpool.Pool, r [2]int, i int) string {
	var out string
	check(d.QueryRow(ctx, "select guarded($1,$2,$3)", r[0], r[1], i).Scan(&out))
	return out
}
func other(a []string) {
	if a[0] == "stress" {
		stress(a)
		return
	}
	slots := num(a[1])
	delay := 0
	if len(a) > 2 {
		delay = num(a[2])
	}
	d := pool(slots, delay)
	defer d.Close()
	switch a[0] {
	case "victim":
		_, e := d.Exec(ctx, "select request_change(2,'start',1,'win')")
		check(e)
		_, e = d.Exec(ctx, "select finish_change(2,1)")
		check(e)
		n := 5000
		if len(a) > 3 {
			n = num(a[3])
		}
		_, e = d.Exec(ctx, "insert into ranges(id) select generate_series(0,$1::int-1)", n)
		check(e)
		claims := take(d, 1)
		for len(claims) == 0 {
			time.Sleep(10 * time.Millisecond)
			claims = take(d, 1)
		}
		r := claims[0]
		for i := 1; i <= 37; i++ {
			if one(d, r, i) != "settled" {
				panic("victim")
			}
		}
		fmt.Println("crash after 37 commits", r)
		syscall.Kill(os.Getpid(), syscall.SIGKILL)
		os.Exit(137)
	case "work":
		var busy, peak, dups, stale, done, paid atomic.Int64
		var wg sync.WaitGroup
		start := time.Now()
		polls := 0
		empty := 0
		var sample []int64
		var mu sync.Mutex
		tick := time.NewTicker(50 * time.Millisecond)
		for range tick.C {
			if time.Since(start) > 320*time.Second {
				panic("timeout")
			}
			free := slots - int(busy.Load())
			if free == 0 {
				continue
			}
			polls++
			batch := take(d, free)
			if len(batch) == 0 {
				empty++
				if empty%10 == 0 {
					var end bool
					check(d.QueryRow(ctx, "select exists(select from ranges) and not exists(select from ranges where finished is null)").Scan(&end))
					if end {
						break
					}
				}
				continue
			}
			for _, r := range batch {
				wg.Add(1)
				if b := busy.Add(1); b > peak.Load() {
					peak.Store(b)
				}
				go func(r [2]int) {
					defer wg.Done()
					defer busy.Add(-1)
					t := time.Now()
					for i := 1; i <= 100; i++ {
						switch one(d, r, i) {
						case "settled":
							paid.Add(1)
						case "duplicate":
							dups.Add(1)
						case "stale":
							stale.Add(1)
							return
						default:
							panic("unexpected")
						}
					}
					tag, e := d.Exec(ctx, "update ranges set finished=clock_timestamp() where id=$1 and gen=$2 and finished is null and expires>clock_timestamp()", r[0], r[1])
					check(e)
					if tag.RowsAffected() == 1 {
						done.Add(1)
					} else {
						stale.Add(1)
					}
					mu.Lock()
					sample = append(sample, time.Since(t).Microseconds())
					mu.Unlock()
				}(r)
			}
		}
		wg.Wait()
		var u syscall.Rusage
		syscall.Getrusage(syscall.RUSAGE_SELF, &u)
		fmt.Printf("worker slots=%d elapsed=%.3f polls=%d empty=%d peak=%d pool=%d paid=%d dup=%d stale=%d done=%d range_p95=%.3f range_p99=%.3f cpu_ms=%d rss_kib=%d\n", slots, time.Since(start).Seconds(), polls, empty, peak.Load(), d.Stat().TotalConns(), paid.Load(), dups.Load(), stale.Load(), done.Load(), quant(sample, 95), quant(sample, 99), (u.Utime.Nano()+u.Stime.Nano())/1000000, u.Maxrss)
	}
}
