package main

import (
	"context"
	"sync"
	"time"
)

// Límite por proceso. Una clave en curso y un único lugar de espera por wallet.
type lane struct{ next chan struct{} }
type lanes struct {
	mu     sync.Mutex
	active map[int]*lane
}

func (g *lanes) enter(ctx context.Context, id int) bool {
	if ctx.Err() != nil {
		return false
	}
	g.mu.Lock()
	if g.active == nil {
		g.active = make(map[int]*lane)
	}
	item := g.active[id]
	if item == nil {
		g.active[id] = &lane{}
		g.mu.Unlock()
		return true
	}
	if item.next != nil {
		g.mu.Unlock()
		return false
	}
	signal := make(chan struct{})
	item.next = signal
	g.mu.Unlock()
	select {
	case <-signal:
		if ctx.Err() != nil {
			g.leave(id)
			return false
		}
		return true
	case <-ctx.Done():
		g.mu.Lock()
		if item.next == signal {
			item.next = nil
			g.mu.Unlock()
		} else {
			g.mu.Unlock()
			g.leave(id)
		}
		return false
	}
}
func (g *lanes) leave(id int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	item := g.active[id]
	if item.next == nil {
		delete(g.active, id)
		return
	}
	close(item.next)
	item.next = nil
}

// Seis inicios como máximo en cualquier segundo, dos en 100 ms.
type window struct {
	mu     sync.Mutex
	recent []time.Time
}

func (w *window) allow() bool { w.mu.Lock(); defer w.mu.Unlock(); return w.at(time.Now()) }
func (w *window) at(t time.Time) bool {
	for len(w.recent) > 0 && t.Sub(w.recent[0]) >= time.Second {
		w.recent = w.recent[1:]
	}
	n := len(w.recent)
	if n >= 6 || n >= 2 && t.Sub(w.recent[n-2]) < 100*time.Millisecond {
		return false
	}
	w.recent = append(w.recent, t)
	return true
}
