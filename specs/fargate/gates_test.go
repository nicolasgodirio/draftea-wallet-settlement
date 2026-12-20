package main

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestWindow(t *testing.T) {
	w := window{}
	now := time.Now()
	for i, want := range []bool{true, true, false, true, true, false, true, true, false, false, false, false, true} {
		if w.at(now.Add(time.Duration(i/3)*250*time.Millisecond)) != want {
			t.Fatal(i)
		}
	}
}
func TestLane(t *testing.T) {
	var g lanes
	var wg sync.WaitGroup
	var active atomic.Int64
	for i := 0; i < 5000; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 50*time.Microsecond)
			defer cancel()
			if !g.enter(ctx, 1) {
				return
			}
			if active.Add(1) != 1 {
				t.Error("doble ingreso")
			}
			active.Add(-1)
			g.leave(1)
		}()
	}
	wg.Wait()
	if len(g.active) != 0 {
		t.Fatal("quedaron permisos retenidos")
	}
}

func TestTurnAndCancellation(t *testing.T) {
	var g lanes
	if !g.enter(ctx, 1) {
		t.Fatal("primer turno")
	}
	c, cancel := context.WithCancel(ctx)
	defer cancel()
	finished := make(chan bool, 1)
	go func() { finished <- g.enter(c, 1) }()
	deadline := time.Now().Add(time.Second)
	for {
		g.mu.Lock()
		ready := g.active[1].next != nil
		g.mu.Unlock()
		if ready {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("sin turno en espera")
		}
		time.Sleep(time.Millisecond)
	}
	if g.enter(ctx, 1) || !g.enter(ctx, 2) {
		t.Fatal("aislamiento")
	}
	g.leave(2)
	cancel()
	if <-finished {
		t.Fatal("ingreso cancelado")
	}
	g.leave(1)
	if g.enter(c, 1) || len(g.active) != 0 {
		t.Fatal("permiso retenido")
	}
}
func TestMinimumPerCaller(t *testing.T) {
	s := snapshot(12, 42)
	if !satisfies(s, 12, 42) || satisfies(s, 12, 43) || satisfies(s, 13, 41) {
		t.Fatal("versión o wallet")
	}
	s.Currency = "USD"
	if satisfies(s, 12, 41) {
		t.Fatal("moneda")
	}
}
