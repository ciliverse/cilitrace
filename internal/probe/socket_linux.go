//go:build linux

package probe

import (
	"context"
	"errors"
	"fmt"
	"net"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
	"golang.org/x/sys/unix"
)

// Socket 每个探测用一个普通套接字，打开 IP_RECVERR 从错误队列里读路由器回的 ICMP。
// 不需要 root；ICMP 用 ping 套接字，要求 net.ipv4.ping_group_range 包含当前用户组。
type Socket struct {
	Protocol string
}

func NewSocket(protocol string) Socket { return Socket{Protocol: protocol} }

func (s Socket) Name() string { return s.Protocol + "·socket" }

func (s Socket) Available() error {
	fd, err := s.open()
	if err != nil {
		return err
	}
	return unix.Close(fd)
}

func (s Socket) open() (int, error) {
	switch s.Protocol {
	case UDPProto:
		return unix.Socket(unix.AF_INET, unix.SOCK_DGRAM|unix.SOCK_CLOEXEC, 0)
	case TCPProto:
		return unix.Socket(unix.AF_INET, unix.SOCK_STREAM|unix.SOCK_NONBLOCK|unix.SOCK_CLOEXEC, 0)
	case ICMPProto:
		return unix.Socket(unix.AF_INET, unix.SOCK_DGRAM|unix.SOCK_CLOEXEC, unix.IPPROTO_ICMP)
	default:
		return -1, fmt.Errorf("不支持的协议 %q", s.Protocol)
	}
}

func (s Socket) Trace(ctx context.Context, dst net.IP, opts Options) (<-chan Hop, error) {
	opts = opts.Normalized()
	dst = dst.To4()
	if dst == nil {
		return nil, fmt.Errorf("只接受 IPv4")
	}
	if err := s.Available(); err != nil {
		return nil, err
	}
	send := func(ctx context.Context, ttl, seq int) (reply, bool) {
		r, err := s.once(ctx, dst, opts.Port, ttl, seq, opts.Timeout)
		return r, err == nil
	}
	return walk(ctx, opts, send, true), nil
}

var errNoReply = errors.New("没有回应")

func (s Socket) once(ctx context.Context, dst net.IP, port, ttl, seq int, timeout time.Duration) (reply, error) {
	fd, err := s.open()
	if err != nil {
		return reply{}, err
	}
	defer unix.Close(fd)
	if err := unix.SetsockoptInt(fd, unix.IPPROTO_IP, unix.IP_TTL, ttl); err != nil {
		return reply{}, err
	}
	if err := unix.SetsockoptInt(fd, unix.IPPROTO_IP, unix.IP_RECVERR, 1); err != nil {
		return reply{}, err
	}
	addr := &unix.SockaddrInet4{Port: port}
	copy(addr.Addr[:], dst)

	events := int16(unix.POLLIN | unix.POLLERR)
	start := time.Now()
	switch s.Protocol {
	case UDPProto:
		if err := unix.Sendto(fd, []byte("CILITRACE"), 0, addr); err != nil {
			return reply{}, err
		}
	case ICMPProto:
		addr.Port = 0
		msg := icmp.Message{Type: ipv4.ICMPTypeEcho, Body: &icmp.Echo{ID: 0, Seq: seq, Data: []byte("CILITRACE")}}
		wb, err := msg.Marshal(nil)
		if err != nil {
			return reply{}, err
		}
		if err := unix.Sendto(fd, wb, 0, addr); err != nil {
			return reply{}, err
		}
	case TCPProto:
		// 连上后立即发 RST 关闭，不留半开连接。
		_ = unix.SetsockoptLinger(fd, unix.SOL_SOCKET, unix.SO_LINGER, &unix.Linger{Onoff: 1, Linger: 0})
		err := unix.Connect(fd, addr)
		switch {
		case err == nil:
			return reply{ip: dst, rtt: time.Since(start), kind: reached}, nil
		case errors.Is(err, unix.ECONNREFUSED):
			return reply{ip: dst, rtt: time.Since(start), kind: reached}, nil
		case !errors.Is(err, unix.EINPROGRESS):
			return reply{}, err
		}
		events = int16(unix.POLLOUT | unix.POLLERR)
	}

	deadline := start.Add(timeout)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	for {
		wait := time.Until(deadline)
		if wait <= 0 || ctx.Err() != nil {
			return reply{}, errNoReply
		}
		pfd := []unix.PollFd{{Fd: int32(fd), Events: events}}
		n, err := unix.Poll(pfd, int(wait.Milliseconds())+1)
		if errors.Is(err, unix.EINTR) {
			continue
		}
		if err != nil {
			return reply{}, err
		}
		if n == 0 {
			return reply{}, errNoReply
		}
		rtt := time.Since(start)
		rev := pfd[0].Revents

		if rev&unix.POLLERR != 0 {
			if r, ok := readErrQueue(fd, dst); ok {
				r.rtt = rtt
				return r, nil
			}
		}
		switch s.Protocol {
		case TCPProto:
			soerr, _ := unix.GetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_ERROR)
			if soerr == 0 || unix.Errno(soerr) == unix.ECONNREFUSED {
				return reply{ip: dst, rtt: rtt, kind: reached}, nil
			}
			return reply{}, unix.Errno(soerr)
		case UDPProto:
			if rev&unix.POLLIN != 0 {
				// 未连接的 UDP 套接字也会收到其他来源的数据，核实发送方后再确认终点。
				var buf [1]byte
				_, from, err := unix.Recvfrom(fd, buf[:], unix.MSG_DONTWAIT)
				peer, ok := from.(*unix.SockaddrInet4)
				if err != nil || !ok || peer.Port != port || !dst.Equal(net.IP(peer.Addr[:])) {
					continue
				}
				return reply{ip: dst, rtt: rtt, kind: reached}, nil
			}
		case ICMPProto:
			if rev&unix.POLLIN != 0 {
				buf := make([]byte, 1500)
				m, from, err := unix.Recvfrom(fd, buf, unix.MSG_DONTWAIT)
				if err != nil {
					continue
				}
				msg, err := icmp.ParseMessage(1, buf[:m])
				if err != nil || msg.Type != ipv4.ICMPTypeEchoReply {
					continue
				}
				ip := dst
				if sa, ok := from.(*unix.SockaddrInet4); ok {
					ip = net.IP(sa.Addr[:]).To4()
				}
				return reply{ip: ip, rtt: rtt, kind: reached}, nil
			}
		}
		if rev&(unix.POLLERR|unix.POLLHUP) != 0 && rev&unix.POLLIN == 0 {
			return reply{}, errNoReply
		}
	}
}

const eeOriginICMP = 2

// readErrQueue 读出一条 ICMP 错误：struct sock_extended_err 后面紧跟出错路由器的 sockaddr_in。
func readErrQueue(fd int, dst net.IP) (reply, bool) {
	buf := make([]byte, 512)
	oob := make([]byte, 512)
	for {
		_, oobn, _, _, err := unix.Recvmsg(fd, buf, oob, unix.MSG_ERRQUEUE|unix.MSG_DONTWAIT)
		if err != nil {
			return reply{}, false
		}
		msgs, err := unix.ParseSocketControlMessage(oob[:oobn])
		if err != nil {
			continue
		}
		for _, m := range msgs {
			if m.Header.Level != unix.SOL_IP || m.Header.Type != unix.IP_RECVERR || len(m.Data) < 16+8 {
				continue
			}
			origin, typ, code := m.Data[4], m.Data[5], m.Data[6]
			if origin != eeOriginICMP {
				continue
			}
			off := m.Data[16:]
			ip := net.IPv4(off[4], off[5], off[6], off[7]).To4()
			switch typ {
			case 11:
				return reply{ip: ip, kind: transit}, true
			case 3:
				if ip.Equal(dst) && (code == 3 || code == 2) {
					return reply{ip: ip, kind: reached}, true
				}
				return reply{ip: ip, kind: unreachable, note: unreachNote(int(code))}, true
			}
		}
	}
}
