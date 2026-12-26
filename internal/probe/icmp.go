package probe

import (
	"context"
	"encoding/binary"
	"fmt"
	"net"
	"os"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
)

// ICMP 使用 raw 套接字。无特权的 ping 套接字收不到路由器的超时消息，不能用来追踪。
type ICMP struct{}

func NewICMP() ICMP { return ICMP{} }

func (ICMP) Name() string { return "icmp·raw" }

func (ICMP) Available() error {
	conn, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return err
	}
	return conn.Close()
}

// Trace 共用一个 raw 套接字，靠 ID 和序号认回应，所以逐个 TTL 依次发。
func (p ICMP) Trace(ctx context.Context, dst net.IP, opts Options) (<-chan Hop, error) {
	opts = opts.Normalized()
	dst = dst.To4()
	if dst == nil {
		return nil, fmt.Errorf("icmp 只接受 IPv4")
	}
	conn, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return nil, err
	}
	p4 := conn.IPv4PacketConn()
	id := os.Getpid() & 0xffff
	send := func(ctx context.Context, ttl, seq int) (reply, bool) {
		peer, rtt, done, err := probeOnce(ctx, conn, p4, dst, ttl, id, seq, opts.Timeout)
		if err != nil || peer == nil {
			return reply{}, false
		}
		kind := transit
		if done && peer.Equal(dst) {
			kind = reached
		}
		return reply{ip: peer.To4(), rtt: rtt, kind: kind}, true
	}
	hops := walk(ctx, opts, send, false)
	out := make(chan Hop)
	go func() {
		defer close(out)
		defer conn.Close()
		for h := range hops {
			out <- h
		}
	}()
	return out, nil
}

func probeOnce(ctx context.Context, conn *icmp.PacketConn, p4 *ipv4.PacketConn, dst net.IP, ttl, id, seq int, timeout time.Duration) (net.IP, time.Duration, bool, error) {
	if p4 == nil {
		return nil, 0, false, fmt.Errorf("没有 IPv4 套接字")
	}
	if err := p4.SetTTL(ttl); err != nil {
		return nil, 0, false, err
	}
	msg := icmp.Message{
		Type: ipv4.ICMPTypeEcho,
		Code: 0,
		Body: &icmp.Echo{ID: id, Seq: seq, Data: []byte("CILITRACE")},
	}
	wb, err := msg.Marshal(nil)
	if err != nil {
		return nil, 0, false, err
	}
	deadline := time.Now().Add(timeout)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	_ = conn.SetWriteDeadline(deadline)
	start := time.Now()
	if _, err := conn.WriteTo(wb, &net.IPAddr{IP: dst}); err != nil {
		return nil, 0, false, err
	}
	buf := make([]byte, 1500)
	for {
		if err := conn.SetReadDeadline(deadline); err != nil {
			return nil, 0, false, err
		}
		n, peer, err := conn.ReadFrom(buf)
		if err != nil {
			return nil, 0, false, err
		}
		raw := icmpPayload(buf[:n])
		parsed, err := icmp.ParseMessage(1, raw)
		if err != nil {
			continue
		}
		reached, ok := replyMatches(parsed, id, seq)
		if !ok {
			continue
		}
		return addrIP(peer), time.Since(start), reached, nil
	}
}

func icmpPayload(b []byte) []byte {
	if len(b) >= 20 && b[0]>>4 == 4 {
		ihl := int(b[0]&0x0f) * 4
		if ihl >= 20 && len(b) >= ihl {
			return b[ihl:]
		}
	}
	return b
}

func replyMatches(msg *icmp.Message, id, seq int) (reached bool, ok bool) {
	switch body := msg.Body.(type) {
	case *icmp.Echo:
		if msg.Type != ipv4.ICMPTypeEchoReply || body.ID != id || body.Seq != seq {
			return false, false
		}
		return true, true
	case *icmp.TimeExceeded:
		gotID, gotSeq, good := embeddedEcho(body.Data)
		if !good || gotID != id || gotSeq != seq {
			return false, false
		}
		return false, true
	default:
		return false, false
	}
}

func embeddedEcho(data []byte) (id, seq int, ok bool) {
	if len(data) < 20 || data[0]>>4 != 4 {
		return 0, 0, false
	}
	ihl := int(data[0]&0x0f) * 4
	if len(data) < ihl+8 {
		return 0, 0, false
	}
	icmpHdr := data[ihl:]
	return int(binary.BigEndian.Uint16(icmpHdr[4:6])), int(binary.BigEndian.Uint16(icmpHdr[6:8])), true
}

func addrIP(addr net.Addr) net.IP {
	switch a := addr.(type) {
	case *net.UDPAddr:
		return a.IP
	case *net.IPAddr:
		return a.IP
	default:
		return nil
	}
}
