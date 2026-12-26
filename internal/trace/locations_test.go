package trace

import (
	"context"
	"net"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/probe"
)

func at(ttl int, lat, lon, ms float64) model.Hop {
	return model.Hop{TTL: ttl, RTTs: []float64{ms}, Sent: 1, Recv: 1,
		Place: &model.Place{Lat: lat, Lon: lon, Located: true}}
}

func TestUDPStopsBeforeTarget(t *testing.T) {
	// 同一组地址库坐标上的多跳，随后两条冲突记录和静默尾段。
	var hops []model.Hop
	for ttl := 7; ttl <= 11; ttl++ {
		hops = append(hops, at(ttl, 1.35, 103.82, 70))
	}
	hops = append(hops, at(12, 1.31, 103.84, 71), at(13, 36, -96, 70), at(14, 34, -84, 72))
	// Simulated PTR matching the provider's site suffix.
	hops[7].Hostname = "example.sg99.ntwk.msn.net"
	for ttl := 15; ttl <= 30; ttl++ {
		hops = append(hops, model.Hop{TTL: ttl, Timeout: true})
	}
	loc := AssessLocations(hops)
	if len(loc) != 8 || loc[13].Status != "distance" || loc[14].Status != "hostname" || loc[14].Hint != "新加坡" {
		t.Fatalf("定位判定 %v", loc)
	}
	if loc[13].FromTTL != 12 || loc[13].DistanceKM < 15000 || loc[13].BudgetKM != 7400 {
		t.Fatalf("missing distance evidence: %+v", loc[13])
	}
	for ttl := 7; ttl <= 12; ttl++ {
		if loc[ttl].Status != "mapped" {
			t.Errorf("TTL %d 应显示", ttl)
		}
	}
	if hops[7].Place.Lat != 34 {
		t.Fatal("不应覆写地址库")
	}
	if got := PlausibleTTLs(hops[4:7]); !got[11] || !got[12] || got[13] {
		t.Fatalf("末个回应不能压过两个位置一致的跳 %v", got)
	}
}

func TestRejectInvalidAndAmbiguousLocations(t *testing.T) {
	hops := []model.Hop{at(1, 0, 12, 10), at(2, 1, 0, 30), at(3, 0, 0, 30), at(4, 45, 181, 45), at(5, -93, 51, 60), at(6, 1, 2, 90), at(7, 1, 2, 120), at(8, 1, 2, 120), at(9, 1, 2, 120)}
	hops[5].IP = "198.18.10.1"
	hops[6].Responders = []string{"1.2.3.4", "1.2.3.5"}
	hops[7].IP = "10.1.2.3"
	hops[8].Hostname = "r.sg1.ntwk.msn.net.example.test"
	got := AssessLocations(hops)
	want := model.Locations{1: {Status: "mapped"}, 2: {Status: "mapped"}, 6: {Status: "reserved"}, 7: {Status: "multiple"}, 9: {Status: "mapped"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

type delayedResolver struct{ active, peak, lookups atomic.Int32 }

func (*delayedResolver) Resolve(context.Context, string) (net.IP, error) { return nil, nil }
func (r *delayedResolver) LookupHostname(ctx context.Context, ip net.IP) string {
	r.lookups.Add(1)
	n := r.active.Add(1)
	defer r.active.Add(-1)
	for old := r.peak.Load(); n > old && !r.peak.CompareAndSwap(old, n); old = r.peak.Load() {
	}
	select {
	case <-time.After(time.Duration(7-int(ip[3])%6) * time.Millisecond):
	case <-ctx.Done():
	}
	return ip.String()
}

func TestPTRBoundedOrderedCached(t *testing.T) {
	provider := new(delayedResolver)
	res := &cachedResolver{Resolver: provider, names: make(map[string]cachedName)}
	for range 2 {
		input := make(chan probe.Hop, 18)
		for ttl := 1; ttl <= 18; ttl++ {
			input <- probe.Hop{TTL: ttl, IP: net.IPv4(1, 1, 1, byte(ttl)).To4(), Recv: 1}
		}
		close(input)
		count := 0
		new(Engine).decorateOrdered(context.Background(), res, input, func(h model.Hop) {
			count++
			if h.TTL != count || h.Hostname != h.IP {
				t.Errorf("跳序或反查结果错乱 %v", h)
			}
		})
		if count != 18 {
			t.Fatalf("收到 %d 条记录", count)
		}
	}
	if peak := provider.peak.Load(); peak < 2 || peak > 6 || provider.lookups.Load() != 18 {
		t.Fatalf("peak=%d lookups=%d", peak, provider.lookups.Load())
	}
}

func TestMultipleRespondersInMTR(t *testing.T) {
	s := &Session{}
	h := at(1, 1, 1, 10)
	h.IP = "1.2.3.4"
	s.upsertHop(h)
	h.IP = "1.2.3.5"
	s.upsertHop(h)
	s.upsertHop(model.Hop{TTL: 1, Timeout: true, Sent: 1})
	got := s.hopsSnapshot()
	if len(got) != 1 || got[0].Sent != 3 || got[0].Recv != 2 || len(got[0].Responders) != 2 || s.locations[1].Status != "multiple" {
		t.Fatalf("多地址跳 %v, %v", got, s.locations)
	}
}

func TestInFlightReverseLookupsAreShared(t *testing.T) {
	provider := new(delayedResolver)
	res := &cachedResolver{Resolver: provider, names: make(map[string]cachedName)}
	input := make(chan probe.Hop, 24)
	for ttl := 1; ttl <= cap(input); ttl++ {
		input <- probe.Hop{TTL: ttl, IP: net.IPv4(1, 1, 1, 6).To4(), Recv: 1}
	}
	close(input)
	new(Engine).decorateOrdered(context.Background(), res, input, func(h model.Hop) {
		if h.Hostname != "1.1.1.6" {
			t.Errorf("bad hostname %q", h.Hostname)
		}
	})
	if n := provider.lookups.Load(); n != 1 {
		t.Errorf("same PTR looked up %d times", n)
	}
}

func BenchmarkStableMTRRound(b *testing.B) {
	s := &Session{}
	hops := make([]model.Hop, 32)
	for i := range hops {
		hops[i] = at(i+1, 1.35+float64(i)*0.02, 103.82, float64(60+i))
		hops[i].IP = net.IPv4(1, 1, 1, byte(i+1)).String()
		s.upsertHop(hops[i])
	}
	b.ReportAllocs()
	for b.Loop() {
		for _, hop := range hops {
			s.upsertHop(hop)
		}
	}
}

func TestMTRReassessesChangedCoordinatesAndLatency(t *testing.T) {
	s := &Session{}
	s.upsertHop(at(1, 1.35, 103.82, 70))
	s.upsertHop(at(2, 1.32, 103.84, 71))
	s.upsertHop(at(3, 36, -96, 250))
	if s.locations[3].Status != "mapped" {
		t.Fatal(s.locations)
	}
	previous := s.locations
	s.upsertHop(at(3, 36, -96, 73))
	if s.locations[3].Status != "distance" || previous[3].Status != "mapped" {
		t.Fatalf("incorrect or mutable snapshot: %v %v", s.locations, previous)
	}
	fixed := at(3, 1.31, 103.84, 75)
	fixed.IP = "1.1.1.3"
	s.upsertHop(fixed)
	if s.locations[3].Status != "mapped" {
		t.Fatal(s.locations)
	}
}
