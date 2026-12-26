package resolve

import (
	"context"
	"fmt"
	"net"
	"time"
)

type Resolver interface {
	Resolve(ctx context.Context, target string) (net.IP, error)
	LookupHostname(ctx context.Context, ip net.IP) string
}

type System struct {
	LookupTimeout time.Duration
}

func (s System) timeout() time.Duration {
	if s.LookupTimeout > 0 {
		return s.LookupTimeout
	}
	return 400 * time.Millisecond
}

func (s System) Resolve(ctx context.Context, target string) (net.IP, error) {
	if ip := net.ParseIP(target); ip != nil {
		v4 := ip.To4()
		if v4 == nil {
			return nil, fmt.Errorf("只支持 IPv4：%s", target)
		}
		return v4, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", target)
	if err != nil {
		return nil, fmt.Errorf("解析 %s：%w", target, err)
	}
	if len(ips) == 0 {
		return nil, fmt.Errorf("解析 %s：没有 IPv4 地址", target)
	}
	return ips[0].To4(), nil
}

func (s System) LookupHostname(ctx context.Context, ip net.IP) string {
	if ip == nil {
		return ""
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout())
	defer cancel()
	names, err := net.DefaultResolver.LookupAddr(ctx, ip.String())
	if err != nil || len(names) == 0 {
		return ""
	}
	name := names[0]
	if len(name) > 0 && name[len(name)-1] == '.' {
		name = name[:len(name)-1]
	}
	return name
}
