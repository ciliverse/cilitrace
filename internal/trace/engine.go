package trace

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/ciliverse/cilitrace/internal/geo"
	"github.com/ciliverse/cilitrace/internal/locale"
	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/probe"
	"github.com/ciliverse/cilitrace/internal/resolve"
)

type Engine struct {
	Resolver resolve.Resolver
	Locator  geo.Locator
	ICMP     probe.ICMP
	System   probe.Traceroute
	Options  probe.Options
}

type Session struct {
	ID         string
	Target     string
	ResolvedIP string
	Probe      string
	Options    probe.Options
	Started    time.Time
	Sources    model.DataSources

	mu        sync.Mutex
	hops      []model.Hop
	events    []model.Event
	summary   *model.Summary
	locations model.Locations
	err       string
	done      bool
	finished  chan struct{}
	subs      map[chan model.Event]struct{}
}

// Start 用 opts 覆盖引擎默认值里填了的字段。
func (e *Engine) Start(ctx context.Context, target string, opts probe.Options) (*Session, error) {
	if target == "" {
		return nil, fmt.Errorf("目标为空")
	}
	if opts.MaxHops < 0 || opts.Queries < 0 || opts.Port < 0 {
		return nil, fmt.Errorf("跳数、次数和端口不能为负数")
	}
	merged := e.Options
	if opts.Protocol != "" {
		merged.Protocol = opts.Protocol
		merged.Port = 0
	}
	if opts.Port > 0 {
		merged.Port = opts.Port
	}
	if opts.MaxHops > 0 {
		merged.MaxHops = opts.MaxHops
	}
	if opts.Queries > 0 {
		merged.Queries = opts.Queries
	}
	if opts.Timeout > 0 {
		merged.Timeout = opts.Timeout
	}
	merged.Continuous = opts.Continuous
	merged = merged.Normalized()
	// 持续探测默认每轮只发 1 次，靠轮数累计丢包和抖动。
	if opts.Continuous && opts.Queries <= 0 {
		merged.Queries = 1
	}
	if err := merged.Validate(); err != nil {
		return nil, err
	}
	id := newID()
	s := &Session{ID: id, Target: target, Options: merged, Started: time.Now(), Sources: e.Sources(), finished: make(chan struct{})}
	go e.run(ctx, s)
	return s, nil
}

func (e *Engine) run(ctx context.Context, s *Session) {
	res := e.Resolver
	if res == nil {
		res = resolve.System{}
	}
	res = &cachedResolver{Resolver: res, names: make(map[string]cachedName)}
	ip, err := res.Resolve(ctx, s.Target)
	if err != nil {
		s.finish(model.Event{}, err)
		return
	}
	s.mu.Lock()
	s.ResolvedIP = ip.String()
	s.mu.Unlock()

	var (
		chosen probe.Probe
		name   string
		first  <-chan probe.Hop
	)
	for _, cand := range e.candidates(s.Options.Protocol) {
		ch, terr := cand.Trace(ctx, ip, s.Options)
		if terr != nil {
			err = terr
			continue
		}
		chosen = cand
		name = cand.Name()
		first = ch
		break
	}
	if chosen == nil {
		s.finish(model.Event{}, fmt.Errorf("%s 探测都不可用：%w", s.Options.Protocol, err))
		return
	}
	s.mu.Lock()
	s.Probe = name
	s.mu.Unlock()

	if !s.Options.Continuous {
		e.drainOnce(ctx, s, res, ip, name, first)
		return
	}

	rounds := 0
	for ctx.Err() == nil {
		var ch <-chan probe.Hop
		if first != nil {
			ch = first
			first = nil
		} else {
			select {
			case <-ctx.Done():
			case <-time.After(200 * time.Millisecond):
			}
			if ctx.Err() != nil {
				break
			}
			next, terr := chosen.Trace(ctx, ip, s.Options)
			if terr != nil {
				break
			}
			ch = next
		}
		e.consumeRound(ctx, s, res, ch)
		rounds++
	}

	hops := s.hopsSnapshot()
	if len(hops) == 0 {
		s.finish(model.Event{}, fmt.Errorf("还没收到任何一跳就停止了"))
		return
	}
	sum := e.summaryOf(s, ip.String(), name, hops, rounds)
	sum.Continuous = true
	sum.Stopped = ctx.Err() != nil
	ev := model.NewEvent("done", s.ID)
	ev.Summary = &sum
	s.finish(ev, nil)
}

func (e *Engine) drainOnce(ctx context.Context, s *Session, res resolve.Resolver, ip net.IP, name string, ch <-chan probe.Hop) {
	var hops []model.Hop
	e.decorateOrdered(ctx, res, ch, func(hop model.Hop) {
		hops = append(hops, hop)
		ev := model.NewEvent("hop", s.ID)
		ev.Hop = &hop
		s.publish(ev)
	})
	if ctx.Err() != nil && len(hops) == 0 {
		s.finish(model.Event{}, fmt.Errorf("还没收到任何一跳就停止了"))
		return
	}
	sum := e.summaryOf(s, ip.String(), name, hops, 1)
	sum.Stopped = ctx.Err() != nil
	ev := model.NewEvent("done", s.ID)
	ev.Summary = &sum
	s.finish(ev, nil)
}

func (e *Engine) consumeRound(ctx context.Context, s *Session, res resolve.Resolver, ch <-chan probe.Hop) {
	e.decorateOrdered(ctx, res, ch, s.upsertHop)
}

func (e *Engine) locator() geo.Locator {
	if e.Locator == nil {
		return geo.Empty{}
	}
	return e.Locator
}

func (e *Engine) Sources() model.DataSources {
	if e != nil {
		if provider, ok := e.Locator.(interface{ Sources() model.DataSources }); ok {
			return provider.Sources()
		}
	}
	return model.DataSources{}
}

func (e *Engine) summaryOf(s *Session, resolved, name string, hops []model.Hop, rounds int) model.Summary {
	sum := Summarize(s.Target, resolved, name, hops)
	sum.Sources = &s.Sources
	sum.Protocol = s.Options.Protocol
	sum.Port = s.Options.Port
	sum.Rounds = rounds
	sum.MaxHops = s.Options.MaxHops
	sum.Queries = s.Options.Queries
	if s.Options.Protocol == probe.ICMPProto {
		sum.Port = 0
	}
	return sum
}

// candidates 按优先级给出可试的探测器：先无特权套接字，ICMP 再试 raw，最后系统 traceroute。
func (e *Engine) candidates(protocol string) []probe.Probe {
	if os.Getenv("CILITRACE_PROBE") == "traceroute" {
		return []probe.Probe{e.System}
	}
	out := []probe.Probe{probe.NewSocket(protocol)}
	if protocol == probe.ICMPProto && e.ICMP.Available() == nil {
		out = append(out, e.ICMP)
	}
	return append(out, e.System)
}

func (e *Engine) decorate(ctx context.Context, res resolve.Resolver, loc geo.Locator, raw probe.Hop) model.Hop {
	hop := model.Hop{
		TTL:        raw.TTL,
		Responders: raw.Responders,
		Sent:       raw.Sent,
		Recv:       raw.Recv,
		Timeout:    raw.Recv == 0 || raw.IP == nil,
		Note:       raw.Note,
		RTTs:       make([]float64, 0, len(raw.RTTs)),
	}
	for _, r := range raw.RTTs {
		hop.RTTs = append(hop.RTTs, float64(r.Microseconds())/1000)
	}
	if raw.IP == nil {
		return hop
	}
	hop.IP = raw.IP.String()
	reached := raw.Final && raw.Note == "" && raw.Recv > 0
	hop.TargetReply = &reached
	hop.Private = geo.IsPrivate(raw.IP)
	hop.Hostname = res.LookupHostname(ctx, raw.IP)
	place := loc.Lookup(raw.IP)
	if hop.Private {
		place.Local = true
		place.Located = false
		place.Lat, place.Lon = 0, 0
	}
	hop.Place = &place
	return hop
}

func (s *Session) publish(ev model.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ev.Hop != nil {
		s.hops = append(s.hops, *ev.Hop)
		s.annotate(&ev, !ev.Hop.Timeout)
	}
	s.events = append(s.events, ev)
	s.fanout(ev)
}

// 调用方持有锁。尾部静默跳不会改变已定位点，复用上次的只读快照。
func (s *Session) annotate(ev *model.Event, changed bool) {
	if changed || s.locations == nil {
		s.locations = AssessLocations(s.hops)
	}
	ev.Locations = s.locations
	ev.ResolvedIP = s.ResolvedIP
}

// keepRTTs 是持续探测每跳保留的最近样本数，够画走势和算抖动。
const keepRTTs = 120

// upsertHop 把同一 TTL 的探测结果累加进去，供持续探测用。
// 事件列表里每个 TTL 只留最新一条，长时间运行也不会越积越多。
func (s *Session) upsertHop(hop model.Hop) {
	s.mu.Lock()
	defer s.mu.Unlock()
	merged := hop
	changed := !hop.Timeout
	found := false
	for i := range s.hops {
		if s.hops[i].TTL != hop.TTL {
			continue
		}
		cur := s.hops[i]
		cur.Sent += hop.Sent
		cur.Recv += hop.Recv
		if len(hop.RTTs) > 0 {
			// 已发布的快照仍在使用旧切片。只复制窗口内保留的样本。
			added := hop.RTTs[max(0, len(hop.RTTs)-keepRTTs):]
			prior := cur.RTTs[max(0, len(cur.RTTs)+len(added)-keepRTTs):]
			cur.RTTs = make([]float64, len(prior)+len(added))
			copy(cur.RTTs, prior)
			copy(cur.RTTs[len(prior):], added)
		}
		if hop.IP != "" {
			if cur.IP != "" && (cur.IP != hop.IP || len(hop.Responders) > 1 || len(cur.Responders) > 1) {
				addrs := slices.Clone(cur.Responders)
				for _, addr := range append([]string{cur.IP, hop.IP}, hop.Responders...) {
					if len(addrs) < keepRTTs && !slices.Contains(addrs, addr) {
						addrs = append(addrs, addr)
					}
				}
				cur.Responders = addrs
			} else {
				cur.Responders = hop.Responders
			}
			cur.IP = hop.IP
			cur.Hostname = hop.Hostname
			cur.Private = hop.Private
			cur.Place = hop.Place
			cur.Note = hop.Note
			if cur.TargetReply == nil || !*cur.TargetReply {
				cur.TargetReply = hop.TargetReply
			}
		}
		cur.Timeout = cur.Recv == 0
		changed = locationChanged(s.hops[i], cur)
		s.hops[i] = cur
		merged = cur
		found = true
		break
	}
	if !found {
		s.hops = append(s.hops, hop)
		sort.Slice(s.hops, func(i, j int) bool { return s.hops[i].TTL < s.hops[j].TTL })
	}
	ev := model.NewEvent("hop", s.ID)
	h := merged
	ev.Hop = &h
	s.annotate(&ev, changed)
	replaced := false
	for i := range s.events {
		if s.events[i].Hop != nil && s.events[i].Hop.TTL == hop.TTL {
			s.events[i] = ev
			replaced = true
			break
		}
	}
	if !replaced {
		s.events = append(s.events, ev)
	}
	s.fanout(ev)
}

func (s *Session) hopsSnapshot() []model.Hop {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]model.Hop(nil), s.hops...)
}

func (s *Session) finish(ev model.Event, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.done {
		return
	}
	if err != nil {
		ev = model.NewEvent("error", s.ID)
		ev.Error = err.Error()
		ev.ErrorEN = locale.English(ev.Error)
		s.err = err.Error()
	} else {
		s.summary = ev.Summary
	}
	s.events = append(s.events, ev)
	s.done = true
	close(s.finished)
	s.fanout(ev)
	for ch := range s.subs {
		close(ch)
	}
	s.subs = nil
}

func (s *Session) Done() <-chan struct{} { return s.finished }

func (s *Session) fanout(ev model.Event) {
	for ch := range s.subs {
		select {
		case ch <- ev:
		default:
			// Event streams can reconnect and replay the session snapshot.
			delete(s.subs, ch)
			close(ch)
		}
	}
}

func (s *Session) Subscribe() (<-chan model.Event, func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ch := make(chan model.Event, len(s.events)+128)
	for _, ev := range s.events {
		if ev.Hop != nil {
			ev.Locations = s.locations
		}
		ch <- ev
	}
	if s.done {
		close(ch)
		return ch, func() {}
	}
	if s.subs == nil {
		s.subs = make(map[chan model.Event]struct{})
	}
	s.subs[ch] = struct{}{}
	return ch, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if _, ok := s.subs[ch]; ok {
			delete(s.subs, ch)
			close(ch)
		}
	}
}

func (s *Session) Snapshot() (hops []model.Hop, summary *model.Summary, errText string, done bool, resolved, probeName string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	hops = append([]model.Hop(nil), s.hops...)
	if s.summary != nil {
		cp := *s.summary
		summary = &cp
	}
	return hops, summary, s.err, s.done, s.ResolvedIP, s.Probe
}

func newID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}
