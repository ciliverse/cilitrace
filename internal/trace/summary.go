package trace

import "github.com/ciliverse/cilitrace/internal/model"

type rttSample struct {
	ttl int
	avg float64
}

func Summarize(target, resolved, probeName string, hops []model.Hop) model.Summary {
	sum := model.Summary{
		Target:     target,
		ResolvedIP: resolved,
		Probe:      probeName,
		Countries:  []string{},
		Networks:   []string{},
	}
	seenC := map[string]bool{}
	seenN := map[string]bool{}
	sum.Locations = AssessLocations(hops)
	var samples []rttSample
	for _, h := range hops {
		if h.Place != nil && !h.Private && !h.Place.Local && !h.Timeout {
			status := sum.Locations[h.TTL].Status
			usable := status == "mapped" || status == "" && !h.Place.Located
			if c := h.Place.Country; c != "" && usable && !seenC[c] {
				seenC[c] = true
				sum.Countries = append(sum.Countries, c)
				en := h.Place.CountryEN
				if en == "" {
					en = c
				}
				sum.CountriesEN = append(sum.CountriesEN, en)
			}
			netw := h.Place.ASN
			if h.Place.Org != "" {
				if netw != "" {
					netw += " " + h.Place.Org
				} else {
					netw = h.Place.Org
				}
			}
			if netw != "" && !seenN[netw] {
				seenN[netw] = true
				sum.Networks = append(sum.Networks, netw)
			}
		} else if h.Private && !seenN["本地"] {
			seenN["本地"] = true
			sum.Networks = append(sum.Networks, "本地")
		}
		if avg, ok := avgRTT(h); ok {
			samples = append(samples, rttSample{ttl: h.TTL, avg: avg})
		}
	}
	sum.BiggestJump = biggestJump(samples)
	return sum
}

// biggestJump 找延迟持续抬高的位置。路由器自己回 ICMP 常常很慢，
// 只看相邻两跳会把这种假尖峰当成跳变，所以比较的是「这一跳及之后的最低延迟」。
func biggestJump(samples []rttSample) *model.Jump {
	n := len(samples)
	if n < 2 {
		return nil
	}
	floor := make([]float64, n)
	for i := n - 1; i >= 0; i-- {
		floor[i] = samples[i].avg
		if i < n-1 && floor[i+1] < floor[i] {
			floor[i] = floor[i+1]
		}
	}
	var best *model.Jump
	for i := 1; i < n; i++ {
		delta := floor[i] - floor[i-1]
		if delta <= 0 {
			continue
		}
		if best == nil || delta > best.DeltaMs {
			best = &model.Jump{FromTTL: samples[i-1].ttl, ToTTL: samples[i].ttl, DeltaMs: delta}
		}
	}
	return best
}

func avgRTT(h model.Hop) (float64, bool) {
	if len(h.RTTs) == 0 {
		return 0, false
	}
	var sum float64
	for _, r := range h.RTTs {
		sum += r
	}
	return sum / float64(len(h.RTTs)), true
}
