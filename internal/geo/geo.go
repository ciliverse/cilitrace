package geo

import (
	"net"

	"github.com/ciliverse/cilitrace/internal/model"
)

type Place = model.Place

type Locator interface {
	Lookup(ip net.IP) Place
}

func IsPrivate(ip net.IP) bool {
	v4 := ip.To4()
	if v4 == nil {
		return false
	}
	return private4.Contains(v4) ||
		private172.Contains(v4) ||
		private192.Contains(v4) ||
		cgnat.Contains(v4) ||
		loopback.Contains(v4) ||
		linkLocal.Contains(v4)
}

// 保留、文档示例和基准测试地址不是公网路由器。特别是代理的
// Fake-IP 可能落在 198.18.0.0/15，不能拿来推断目标机房。
func IsReserved(ip net.IP) bool {
	if ip.To4() == nil {
		return false
	}
	for _, network := range reserved {
		if network.Contains(ip) {
			return true
		}
	}
	return false
}

var reserved = []*net.IPNet{
	mustCIDR("0.0.0.0/8"), mustCIDR("192.0.2.0/24"), mustCIDR("198.18.0.0/15"),
	mustCIDR("198.51.100.0/24"), mustCIDR("203.0.113.0/24"), mustCIDR("224.0.0.0/3"),
}

var (
	private4   = mustCIDR("10.0.0.0/8")
	private172 = mustCIDR("172.16.0.0/12")
	private192 = mustCIDR("192.168.0.0/16")
	cgnat      = mustCIDR("100.64.0.0/10")
	loopback   = mustCIDR("127.0.0.0/8")
	linkLocal  = mustCIDR("169.254.0.0/16")
)

func mustCIDR(s string) *net.IPNet {
	_, n, err := net.ParseCIDR(s)
	if err != nil {
		panic(err)
	}
	return n
}

type Empty struct{}

func (Empty) Lookup(ip net.IP) Place {
	if ip == nil {
		return Place{}
	}
	if IsPrivate(ip) {
		return Place{Local: true}
	}
	return Place{}
}
