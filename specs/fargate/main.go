package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	errs "errors"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
	"io"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

var ctx = context.Background()

func check(err error) {
	if err != nil {
		panic(err)
	}
}
func num(s string) int { v, err := strconv.Atoi(s); check(err); return v }
func pool(n int, us int) *pgxpool.Pool {
	c, err := pgxpool.ParseConfig("postgres://postgres@db/?sslmode=disable")
	check(err)
	c.MaxConns = int32(n)
	c.ConnConfig.RuntimeParams["commit_delay"] = strconv.Itoa(us)
	c.ConnConfig.RuntimeParams["commit_siblings"] = "0"
	c.ConnConfig.ConnectTimeout = 2 * time.Second
	db, err := pgxpool.NewWithConfig(ctx, c)
	check(err)
	check(db.Ping(ctx))
	return db
}

var priv = ed25519.NewKeyFromSeed(make([]byte, 32)) // exclusivamente fixture local
var pub = priv.Public().(ed25519.PublicKey)

func sign(s string) string {
	return base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv, []byte(s)))
}
func valid(s, signature string) bool {
	b, e := base64.RawURLEncoding.DecodeString(signature)
	return e == nil && ed25519.Verify(pub, []byte(s), b)
}

type Snapshot struct {
	Wallet               int
	Available, Held, Seq int64
	Currency             string
	Padding              string
}

func snapshot(w int, seq int64) Snapshot {
	return Snapshot{w, 100000000, 0, seq, "MXN", strings.Repeat("s", 420)}
}
func cache() *redis.Client {
	return redis.NewClient(&redis.Options{Addr: "cache:6379", PoolSize: 4, MaxActiveConns: 4, MaxRetries: -1})
}
func key(w int) string { return "balance:{" + strconv.Itoa(w) + "}:MXN" }

const script = "local a=redis.call('GET',KEYS[1]); if a and tonumber(cjson.decode(a).Seq)>=tonumber(ARGV[1]) then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'EX',300);return 1"

func project(rate, seconds int) {
	c := cache()
	start := time.Now()
	n := 0
	var d []int64
	for n < rate*seconds {
		if seconds > 1 {
			time.Sleep(time.Until(start.Add(time.Duration(n) * time.Second / time.Duration(rate))))
		}
		t := time.Now()
		_, err := c.Pipelined(ctx, func(p redis.Pipeliner) error {
			for j := 0; j < 100; j++ {
				w := 25002 + n%25000
				seq := time.Now().UnixMilli()
				if seconds == 1 {
					seq = 1
				}
				b, _ := json.Marshal(snapshot(w, seq))
				p.Eval(ctx, script, []string{key(w)}, seq, b)
				n++
			}
			return nil
		})
		check(err)
		d = append(d, time.Since(t).Microseconds())
	}
	fmt.Printf("projection,scheduled=%d/s,ops=%d,elapsed=%.3f,batch_p99=%.3fms\n", rate, n, time.Since(start).Seconds(), quant(d, 99))
}

type Order struct{ ID, Quote string }

// El fixture es de un único libro MXN con identidad global de wallet.
func satisfies(s Snapshot, wallet int, minimum int64) bool {
	return s.Seq >= minimum && s.Wallet == wallet && s.Currency == "MXN"
}
func serve(kind string, limit, delay int) {
	db := pool(limit, delay)
	c := cache()
	var next atomic.Int64
	var group singleflight.Group
	var gate window
	var wallets lanes
	var hits, misses, errors, ops, active, peak atomic.Int64
	http.HandleFunc("/stats", func(w http.ResponseWriter, r *http.Request) {
		var u syscall.Rusage
		syscall.Getrusage(syscall.RUSAGE_SELF, &u)
		s := db.Stat()
		fmt.Fprintf(w, "ops=%d hits=%d misses=%d err=%d peak=%d pool=%d wait_ms=%d cpu_ms=%d rss_kib=%d", ops.Load(), hits.Load(), misses.Load(), errors.Load(), peak.Load(), s.TotalConns(), s.AcquireDuration().Milliseconds(), (u.Utime.Nano()+u.Stime.Nano())/1000000, u.Maxrss)
	})
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		ops.Add(1)
		a := active.Add(1)
		defer active.Add(-1)
		for x := peak.Load(); a > x; x = peak.Load() {
			if peak.CompareAndSwap(x, a) {
				break
			}
		}
		fail := func(code int) {
			if code == http.StatusServiceUnavailable {
				w.Header().Set("Retry-After", "1")
			}
			errors.Add(1)
			http.Error(w, "error", code)
		}
		id := r.Header.Get("Wallet")
		if !valid(id, r.Header.Get("Authorization")) {
			fail(403)
			return
		}
		i, _ := strconv.Atoi(id)
		ctx := r.Context()
		var s Snapshot
		if kind == "bet" || kind == "bet-control" {
			var o Order
			if json.NewDecoder(r.Body).Decode(&o) != nil || !valid("1:1:2", o.Quote) {
				fail(403)
				return
			}
			query := db.QueryRow
			if kind == "bet" {
				wait, cancel := context.WithTimeout(ctx, 350*time.Millisecond)
				defer cancel()
				if !wallets.enter(wait, i) {
					fail(503)
					return
				}
				defer wallets.leave(i)
				conn, err := db.Acquire(wait)
				if err != nil {
					fail(503)
					return
				}
				defer conn.Release()
				query = conn.QueryRow
			}
			var out string
			err := query(ctx, "SELECT place($1,1,'infinity',$2,1)", o.ID, i).Scan(&out)
			if err != nil || out != "accepted" {
				fail(503)
				return
			}
			w.Write([]byte(`{"accepted":true}`))
			return
		}
		min, _ := strconv.ParseInt(r.Header.Get("Min"), 10, 64)
		v, err := c.Get(ctx, key(i)).Bytes()
		if err == nil && json.Unmarshal(v, &s) == nil && satisfies(s, i, min) {
			hits.Add(1)
		} else {
			misses.Add(1)
			fetch := func() (interface{}, error) {
				if kind == "bounded" {
					now := time.Now().UnixNano()
					prev := next.Load()
					if now < prev || !next.CompareAndSwap(prev, now+166666667) {
						return nil, errs.New("limit")
					}
				}
				if kind == "collect" {
					time.Sleep(6 * time.Millisecond)
				}
				if (kind == "rolling" || kind == "collect") && !gate.allow() {
					return nil, errs.New("limit")
				}

				cx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
				defer cancel()
				v := snapshot(i, 0)
				e := db.QueryRow(cx, "select available,held,seq from wallet where id=$1", i).Scan(&v.Available, &v.Held, &v.Seq)
				return v, e
			}
			var hit interface{}
			var e error
			if kind == "rolling" || kind == "collect" {
				select {
				case res := <-group.DoChan(key(i), fetch):
					hit, e = res.Val, res.Err
				case <-ctx.Done():
					return
				}
			} else {
				hit, e = fetch()
			}
			if e != nil {
				fail(503)
				return
			}
			s = hit.(Snapshot)
			if !satisfies(s, i, min) {
				fail(503)
				return
			}

		}
		json.NewEncoder(w).Encode(s)
	})
	check(http.ListenAndServe(":8080", nil))
}
func quant(a []int64, p int) float64 {
	if len(a) == 0 {
		return 0
	}
	sort.Slice(a, func(i, j int) bool { return a[i] < a[j] })
	return float64(a[(len(a)*p+99)/100-1]) / 1000
}

type sample struct {
	lat, lag int64
	ok       bool
	end      time.Duration
}

func load(host, kind string, rate, seconds, miss int, tag string) {
	base := "http://" + host + ":8080/"
	h := http.Client{Transport: &http.Transport{MaxIdleConns: 512, MaxIdleConnsPerHost: 512}, Timeout: 3 * time.Second}
	stats := func() string {
		r, e := h.Get(base + "stats")
		check(e)
		defer r.Body.Close()
		b, _ := io.ReadAll(r.Body)
		return string(b)
	}
	keys := map[string]string{}
	for j := 2; j <= 50001; j++ {
		s := strconv.Itoa(j)
		keys[s] = sign(s)
	}
	quote := sign("1:1:2")
	before := stats()
	start := time.Now().Add(100 * time.Millisecond)
	n := rate * seconds
	results := make([]sample, n)
	var wg sync.WaitGroup
	for j := 0; j < n; j++ {
		due := start.Add(time.Duration(j) * time.Second / time.Duration(rate))
		if j%max(1, rate/2000) == 0 {
			time.Sleep(time.Until(due))
		}
		wg.Add(1)
		go func(j int, due time.Time) {
			defer wg.Done()
			id := 2 + (j*7919)%25000
			if kind == "get" {
				id += 25000
				x := uint32(j + 5)
				x = (x ^ (x >> 16)) * 0x7feb352d
				x = (x ^ (x >> 15)) * 0x846ca68b
				x = x ^ (x >> 16)
				if (miss > 0 && j%miss == 0) || (miss < 0 && int(x)%(-miss) == 0) {
					id = 2 + (j % 25000)
				}
			}
			if miss == 99999 && j%1000 < 5 {
				id = 2
			}
			var req *http.Request
			if kind == "get" {
				req, _ = http.NewRequest("GET", base, nil)
				req.Header.Set("Min", "1")
			} else {
				b, _ := json.Marshal(Order{tag + ":" + strconv.Itoa(j), quote})
				req, _ = http.NewRequest("POST", base, bytes.NewReader(b))
			}
			wid := strconv.Itoa(id)
			req.Header.Set("Wallet", wid)
			req.Header.Set("Authorization", keys[wid])
			req.Header.Set("X-Trace", strings.Repeat("x", 512))
			t := time.Now()
			resp, e := h.Do(req)
			ok := false
			if e == nil {
				body, err := io.ReadAll(resp.Body)
				resp.Body.Close()
				ok = resp.StatusCode == 200 && err == nil
				if kind == "get" {
					var s Snapshot
					ok = ok && json.Unmarshal(body, &s) == nil && s.Wallet == id && s.Seq >= 1
				} else {
					ok = ok && bytes.Contains(body, []byte("true"))
				}
			}
			results[j] = sample{time.Since(due).Microseconds(), t.Sub(due).Microseconds(), ok, time.Since(start)}
		}(j, due)
	}
	wg.Wait()
	elapsed := time.Since(start).Seconds()
	var all, lag []int64
	errs, late, in := 0, 0, 0
	for _, r := range results {
		if !r.ok {
			errs++
			continue
		}
		if r.lat >= 400000 {
			late++
		}
		if r.end <= time.Duration(seconds)*time.Second {
			in++
		}
		all = append(all, r.lat)
		lag = append(lag, r.lag)
	}
	fmt.Printf("%s,%s,%d,%d,%d,%d,%d,%d,%.3f,%.3f,%.3f,%.3f,%.3f,%s,%s\n", tag, kind, rate, seconds, miss, n, errs, late, float64(in)/float64(seconds), elapsed, quant(all, 95), quant(all, 99), quant(lag, 99), before, stats())
}
func main() {
	a := os.Args[1:]
	switch a[0] {
	case "serve":
		serve(a[1], num(a[2]), num(a[3]))
	case "load":
		load(a[1], a[2], num(a[3]), num(a[4]), num(a[5]), a[6])
	case "project":
		project(num(a[1]), num(a[2]))
	default:
		other(a)
	}
}
