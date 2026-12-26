package trace

import (
	"math"
	"net"
	"regexp"
	"strings"

	"github.com/ciliverse/cilitrace/internal/geo"
	"github.com/ciliverse/cilitrace/internal/model"
)

const (
	earthKm = 6371.0
	// 光纤中的往返时间提供粗略的距离预算。路径非对称、定位误差等都会影响判断。
	kmPerRTTms = 100.0
	slackKm    = 400.0
)

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	rad := math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLon := (lon2 - lon1) * rad
	h := math.Pow(math.Sin(dLat/2), 2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Pow(math.Sin(dLon/2), 2)
	return 2 * earthKm * math.Asin(math.Min(1, math.Sqrt(h)))
}

// 只匹配已知运营商的完整 PTR 命名格式。站点代号可以揭示城市库冲突，
// 不能提供路由器实际坐标，不能代替库记录，也不能推广到其他域名。
var msnSite = regexp.MustCompile(`(?:^|\.)(sg|tyo)[0-9]+\.ntwk\.msn\.net\.?$`)

func siteHint(host string, p *model.Place) (string, bool) {
	if host == "" {
		return "", false
	}
	m := msnSite.FindStringSubmatch(strings.ToLower(host))
	if m == nil {
		return "", false
	}
	lat, lon, city := 1.35, 103.82, "新加坡"
	if m[1] == "tyo" {
		lat, lon, city = 35.68, 139.69, "东京"
	}
	return city, haversineKm(p.Lat, p.Lon, lat, lon) > slackKm
}

func locatable(h model.Hop) bool {
	p := h.Place
	return !h.Private && !h.Timeout && len(h.RTTs) > 0 && p != nil && !p.Local && p.Located &&
		math.Abs(p.Lat) <= 90 && math.Abs(p.Lon) <= 180 && (p.Lat != 0 || p.Lon != 0)
}

func minimumRTT(h model.Hop) float64 {
	low := math.Inf(1)
	for _, r := range h.RTTs {
		if r >= 0 && r < low {
			low = r
		}
	}
	return low
}

// MTR 的发送计数和普通延迟波动不参与定位。只在判定输入改变时重算整条路径。
func locationChanged(a, b model.Hop) bool {
	if a.Timeout != b.Timeout || a.IP != b.IP || a.Hostname != b.Hostname || a.Private != b.Private ||
		(len(a.Responders) > 1) != (len(b.Responders) > 1) || (a.Place == nil) != (b.Place == nil) {
		return true
	}
	if a.Place == nil || len(a.Responders) > 1 {
		return false
	}
	return *a.Place != *b.Place || minimumRTT(a) != minimumRTT(b)
}

// AssessLocations 是历史、实时和汇总唯一的落点规则。未收到目标响应时，
// 最后一台返回 TTL 超时的中间路由器没有任何特殊权重。
func AssessLocations(hops []model.Hop) model.Locations {
	type point struct {
		ttl              int
		lat, lon, budget float64
	}
	out := make(model.Locations)
	pts := make([]point, 0, len(hops))
	for _, h := range hops {
		switch {
		case h.Timeout:
			continue
		case len(h.Responders) > 1:
			out[h.TTL] = model.Location{Status: "multiple"}
			continue
		case h.Private || h.Place != nil && h.Place.Local || geo.IsPrivate(net.ParseIP(h.IP)):
			continue
		case geo.IsReserved(net.ParseIP(h.IP)):
			out[h.TTL] = model.Location{Status: "reserved"}
			continue
		case !locatable(h):
			continue
		}
		hint, conflict := siteHint(h.Hostname, h.Place)
		if conflict {
			out[h.TTL] = model.Location{Status: "hostname", Hint: hint}
			continue
		}
		low := minimumRTT(h)
		if math.IsInf(low, 1) {
			continue
		}
		out[h.TTL] = model.Location{Status: "distance", Hint: hint}
		pts = append(pts, point{h.TTL, h.Place.Lat, h.Place.Lon, low*kmPerRTTms + slackKm})
	}

	// 整条路径可行时，所有点都应保留，无需建立动态规划表。
	full, km := true, 0.0
	for i := 1; i < len(pts); i++ {
		a, b := pts[i-1], pts[i]
		km += haversineKm(a.lat, a.lon, b.lat, b.lon)
		if km > b.budget {
			full = false
			break
		}
	}
	if full {
		for _, p := range pts {
			entry := out[p.ttl]
			entry.Status = "mapped"
			out[p.ttl] = entry
		}
		return out
	}

	// 对每个末点和已选点数保留累计距离最短的子路径。只留一个
	// 最长前缀会丢掉能到达后续节点的短路径。最多 64 跳。
	type path struct {
		km   float64
		bits uint64
	}
	n := len(pts)
	paths := make([][]path, n)
	best, longest := path{}, 0
	for j, b := range pts {
		paths[j] = make([]path, j+2)
		bit := uint64(1) << j
		paths[j][1] = path{bits: bit}
		for i, a := range pts[:j] {
			step := haversineKm(a.lat, a.lon, b.lat, b.lon)
			if step > b.budget {
				continue
			}
			for k, prefix := range paths[i] {
				d := prefix.km + step
				if prefix.bits == 0 || d > b.budget {
					continue
				}
				dst := &paths[j][k+1]
				if dst.bits == 0 || d < dst.km {
					*dst = path{d, prefix.bits | bit}
				}
			}
		}
		for k, v := range paths[j] {
			if v.bits != 0 && (k > longest || k == longest && v.km < best.km) {
				best, longest = v, k
			}
		}
	}
	// 若多个候选彼此完全矛盾，单靠先后顺序无法确定哪一个可信。
	if n > 1 && longest == 1 {
		return out
	}
	last := -1
	for i, p := range pts {
		entry := out[p.ttl]
		if best.bits&(uint64(1)<<i) != 0 {
			last = i
			entry.Status = "mapped"
		} else if last >= 0 {
			a := pts[last]
			d := haversineKm(a.lat, a.lon, p.lat, p.lon)
			if d > p.budget && math.Round(d) > math.Round(p.budget) {
				entry.FromTTL = a.ttl
				entry.DistanceKM = int(math.Round(d))
				entry.BudgetKM = int(math.Round(p.budget))
			}
		}
		out[p.ttl] = entry
	}
	return out
}

func PlausibleTTLs(hops []model.Hop) map[int]bool {
	keep := map[int]bool{}
	for ttl, entry := range AssessLocations(hops) {
		if entry.Status == "mapped" {
			keep[ttl] = true
		}
	}
	return keep
}
