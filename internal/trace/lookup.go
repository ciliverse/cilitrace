package trace

import (
	"context"
	"net"
	"sync"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/probe"
	"github.com/ciliverse/cilitrace/internal/resolve"
)

// 每次追踪单独缓存 PTR，持续追踪中也会定期重新解析。
type cachedName struct {
	value   string
	expires time.Time
}

type nameLookup struct {
	ready chan struct{}
	value string
}

type cachedResolver struct {
	resolve.Resolver
	mu      sync.Mutex
	names   map[string]cachedName
	pending map[string]*nameLookup
}

func (r *cachedResolver) LookupHostname(ctx context.Context, ip net.IP) string {
	key := ip.String()
	r.mu.Lock()
	if entry := r.names[key]; time.Now().Before(entry.expires) {
		r.mu.Unlock()
		return entry.value
	}
	if call := r.pending[key]; call != nil {
		r.mu.Unlock()
		select {
		case <-call.ready:
			return call.value
		case <-ctx.Done():
			return ""
		}
	}
	if r.pending == nil {
		r.pending = make(map[string]*nameLookup)
	}
	call := &nameLookup{ready: make(chan struct{})}
	r.pending[key] = call
	r.mu.Unlock()
	name := r.Resolver.LookupHostname(ctx, ip)
	ttl := 5 * time.Minute
	if name == "" {
		ttl = 30 * time.Second
	}
	r.mu.Lock()
	if len(r.names) >= 256 {
		clear(r.names)
	}
	if ctx.Err() == nil {
		r.names[key] = cachedName{name, time.Now().Add(ttl)}
	}
	delete(r.pending, key)
	call.value = name
	close(call.ready)
	r.mu.Unlock()
	return name
}

// 慢速 PTR 查询互相并行，仍按探测顺序发布，避免在地图上先画出跨跳的连线。
func (e *Engine) decorateOrdered(ctx context.Context, res resolve.Resolver, input <-chan probe.Hop, publish func(model.Hop)) {
	const workers = 6
	loc := e.locator()
	queue := make(chan chan model.Hop, workers-1)
	go func() {
		defer close(queue)
		for raw := range input {
			ready := make(chan model.Hop, 1)
			queue <- ready
			if raw.IP == nil {
				ready <- e.decorate(ctx, res, loc, raw)
				continue
			}
			go func() {
				ready <- e.decorate(ctx, res, loc, raw)
			}()
		}
	}()
	for ready := range queue {
		publish(<-ready)
	}
}
