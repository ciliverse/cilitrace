package probe

import (
	"context"
	"fmt"
	"net"
	"slices"
	"time"
)

const (
	ICMPProto = "icmp"
	UDPProto  = "udp"
	TCPProto  = "tcp"
)

type Options struct {
	Protocol string
	Port     int
	MaxHops  int
	Queries  int
	Timeout  time.Duration
	// Continuous 为真时反复探测同一目标，直到上下文取消（类似 mtr）。
	Continuous bool
}

func DefaultPort(protocol string) int {
	switch protocol {
	case TCPProto:
		return 443
	case UDPProto:
		return 33434
	default:
		return 0
	}
}

func (o Options) Normalized() Options {
	if o.Protocol == "" {
		o.Protocol = ICMPProto
	}
	if o.Port <= 0 {
		o.Port = DefaultPort(o.Protocol)
	}
	if o.MaxHops <= 0 {
		o.MaxHops = 30
	}
	if o.Queries <= 0 {
		o.Queries = 3
	}
	if o.Timeout <= 0 {
		o.Timeout = time.Second
	}
	return o
}

func (o Options) Validate() error {
	switch o.Protocol {
	case ICMPProto, UDPProto, TCPProto:
	default:
		return fmt.Errorf("不支持的协议 %q，可选 icmp、udp、tcp", o.Protocol)
	}
	if o.Port < 0 || o.Port > 65535 {
		return fmt.Errorf("端口 %d 不在 1 到 65535 之间", o.Port)
	}
	if o.MaxHops > 64 {
		return fmt.Errorf("最大跳数不能超过 64")
	}
	if o.Queries > 10 {
		return fmt.Errorf("每跳探测次数不能超过 10")
	}
	return nil
}

// Hop 是探测层看到的一跳。超时的跳 IP 为空，仍要交给上层保留。
type Hop struct {
	TTL        int
	IP         net.IP
	Responders []string
	RTTs       []time.Duration
	Sent       int
	Recv       int
	Final      bool
	// Note 记录不可达之类的标记，例如 !H、!N、!X。
	Note string
}

// 不把同一跳多个地址的样本全部归给最后一台路由器。
func (h *Hop) addResponder(ip net.IP) {
	if ip == nil {
		return
	}
	if h.IP == nil {
		h.IP = ip
		return
	}
	if h.IP.Equal(ip) {
		return
	}
	if len(h.Responders) == 0 {
		h.Responders = []string{h.IP.String()}
	}
	if addr := ip.String(); !slices.Contains(h.Responders, addr) {
		h.Responders = append(h.Responders, addr)
	}
}

type Probe interface {
	Name() string
	Trace(ctx context.Context, dst net.IP, opts Options) (<-chan Hop, error)
}

type outcome int

const (
	transit outcome = iota
	reached
	unreachable
)

type reply struct {
	ip   net.IP
	rtt  time.Duration
	kind outcome
	note string
}

// sendOnce 发一个 TTL 受限的探测，等到回应或超时。超时返回 ok=false。
type sendOnce func(ctx context.Context, ttl, seq int) (reply, bool)

// walk 按 TTL 逐跳探测，按顺序吐出结果，到达目标或遇到不可达就停。
// concurrent 为真时各个 TTL 同时发出，只要求 send 本身互不干扰。
func walk(ctx context.Context, opts Options, send sendOnce, concurrent bool) <-chan Hop {
	out := make(chan Hop)
	go func() {
		defer close(out)
		ctx, cancel := context.WithCancel(ctx)
		defer cancel()

		probeTTL := func(ttl int) Hop {
			hop := Hop{TTL: ttl, Sent: opts.Queries}
			for q := 0; q < opts.Queries; q++ {
				if ctx.Err() != nil {
					break
				}
				r, ok := send(ctx, ttl, ttl*16+q)
				if !ok {
					continue
				}
				hop.Recv++
				hop.RTTs = append(hop.RTTs, r.rtt)
				hop.addResponder(r.ip)
				if r.kind == reached || r.kind == unreachable && !hop.Final {
					hop.IP = r.ip
					hop.Final = true
					hop.Note = r.note
				}
			}
			return hop
		}

		results := make([]chan Hop, opts.MaxHops+1)
		if concurrent {
			for ttl := 1; ttl <= opts.MaxHops; ttl++ {
				results[ttl] = make(chan Hop, 1)
				go func(ttl int) {
					select {
					case <-ctx.Done():
						return
					case <-time.After(time.Duration(ttl-1) * 25 * time.Millisecond):
					}
					results[ttl] <- probeTTL(ttl)
				}(ttl)
			}
		}

		for ttl := 1; ttl <= opts.MaxHops; ttl++ {
			var hop Hop
			if concurrent {
				select {
				case <-ctx.Done():
					return
				case hop = <-results[ttl]:
				}
			} else {
				hop = probeTTL(ttl)
			}
			if ctx.Err() != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case out <- hop:
			}
			if hop.Final {
				return
			}
		}
	}()
	return out
}

func unreachNote(code int) string {
	switch code {
	case 0:
		return "!N"
	case 1:
		return "!H"
	case 2:
		return "!P"
	case 9, 10, 13:
		return "!X"
	default:
		return fmt.Sprintf("!<%d>", code)
	}
}
