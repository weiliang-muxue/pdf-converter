package main

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// One connection per open desktop tab. A browser refresh can disconnect and
// reconnect in either order. Remote server users never create these sessions.
type desktopPages struct {
	mu    sync.Mutex
	count int
	timer *time.Timer
	stop  context.CancelFunc
}

func (p *desktopPages) startTimer(delay time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.armLocked(delay)
}

func (p *desktopPages) armLocked(delay time.Duration) {
	var timer *time.Timer
	timer = time.AfterFunc(delay, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.count == 0 && p.timer == timer {
			p.stop()
		}
	})
	p.timer = timer
}

func (p *desktopPages) close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.timer != nil {
		p.timer.Stop()
		p.timer = nil
	}
}

func (p *desktopPages) serve(w http.ResponseWriter, r *http.Request) {
	upgrader := websocket.Upgrader{}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	p.mu.Lock()
	p.count++
	if p.timer != nil {
		p.timer.Stop()
		p.timer = nil
	}
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.count--
		if p.count == 0 {
			p.armLocked(5 * time.Second)
		}
	}()
	conn.SetReadLimit(64)
	// The page sends no payload. Closing the socket or exiting the browser
	// releases the local TCP connection, even without any unload event.
	_, _, _ = conn.ReadMessage()
}
