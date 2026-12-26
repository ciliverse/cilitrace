package probe

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type Traceroute struct {
	Bin string
}

func NewTraceroute() Traceroute { return Traceroute{} }

func (Traceroute) Name() string { return "traceroute" }

func tracerouteArgs(dst net.IP, opts Options) []string {
	args := []string{
		"-n",
		"-q", strconv.Itoa(opts.Queries),
		"-m", strconv.Itoa(opts.MaxHops),
		"-w", strconv.Itoa(seconds(opts.Timeout)),
	}
	switch opts.Protocol {
	case TCPProto:
		args = append(args, "-T", "-p", strconv.Itoa(opts.Port))
	case UDPProto:
		args = append(args, "-U", "-p", strconv.Itoa(opts.Port))
	default:
		args = append(args, "-I")
	}
	return append(args, dst.String())
}

func (t Traceroute) bin() string {
	if t.Bin != "" {
		return t.Bin
	}
	if path, err := exec.LookPath("traceroute"); err == nil {
		return path
	}
	return "traceroute"
}

func (t Traceroute) Trace(ctx context.Context, dst net.IP, opts Options) (<-chan Hop, error) {
	opts = opts.Normalized()
	dst = dst.To4()
	if dst == nil {
		return nil, fmt.Errorf("traceroute 回退只接受 IPv4")
	}
	cmd := exec.CommandContext(ctx, t.bin(), tracerouteArgs(dst, opts)...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("启动 traceroute：%w", err)
	}
	out := make(chan Hop)
	go func() {
		defer close(out)
		defer cmd.Wait()
		sc := bufio.NewScanner(stdout)
		for sc.Scan() {
			hop, ok := ParseTracerouteLine(sc.Text(), opts.Queries)
			if !ok {
				continue
			}
			if hop.Recv > 0 && (hop.IP.Equal(dst) || slices.Contains(hop.Responders, dst.String())) {
				hop.Final = true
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
	return out, nil
}

var (
	hopLine = regexp.MustCompile(`^\s*(\d+)\s+(.*)$`)
	ipPat   = regexp.MustCompile(`\b(\d{1,3}(?:\.\d{1,3}){3})\b`)
	rttPat  = regexp.MustCompile(`([0-9]+(?:\.[0-9]+)?)\s*ms`)
	notePat = regexp.MustCompile(`!(?:[A-Za-z]|<[0-9]+>|[0-9]+)`)
)

func seconds(d time.Duration) int {
	s := int(d.Seconds())
	if s < 1 {
		return 1
	}
	return s
}

func ParseTracerouteLine(line string, queries int) (Hop, bool) {
	m := hopLine.FindStringSubmatch(line)
	if m == nil {
		return Hop{}, false
	}
	ttl, err := strconv.Atoi(m[1])
	if err != nil {
		return Hop{}, false
	}
	rest := m[2]
	hop := Hop{TTL: ttl, Sent: queries, Note: notePat.FindString(rest)}
	for _, ipm := range ipPat.FindAllStringSubmatch(rest, -1) {
		hop.addResponder(net.ParseIP(ipm[1]).To4())
	}
	for _, r := range rttPat.FindAllStringSubmatch(rest, -1) {
		ms, err := strconv.ParseFloat(r[1], 64)
		if err != nil {
			continue
		}
		hop.RTTs = append(hop.RTTs, time.Duration(ms*float64(time.Millisecond)))
	}
	hop.Recv = len(hop.RTTs)
	if queries <= 0 {
		stars := strings.Count(rest, "*")
		hop.Sent = hop.Recv + stars
	}
	return hop, true
}
