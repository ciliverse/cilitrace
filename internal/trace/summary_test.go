package trace

import (
	"testing"

	"github.com/ciliverse/cilitrace/internal/model"
)

func TestSummarizeBiggestJump(t *testing.T) {
	hops := []model.Hop{
		{TTL: 1, RTTs: []float64{10, 10, 10}, Place: &model.Place{Country: "中国", ASN: "AS1", Org: "lan"}, Private: true},
		{TTL: 2, Timeout: true},
		{TTL: 3, RTTs: []float64{40, 40}, Place: &model.Place{Country: "中国", ASN: "AS64496", Org: "Example Transit"}},
		{TTL: 4, RTTs: []float64{55}, Place: &model.Place{Country: "美国", ASN: "AS64497", Org: "Example Network"}},
	}
	sum := Summarize("example.test", "192.0.2.42", "icmp", hops)
	if len(sum.Countries) != 2 || sum.Countries[0] != "中国" || sum.Countries[1] != "美国" {
		t.Fatalf("countries: %#v", sum.Countries)
	}
	if sum.BiggestJump == nil || sum.BiggestJump.FromTTL != 1 || sum.BiggestJump.ToTTL != 3 {
		t.Fatalf("jump: %#v", sum.BiggestJump)
	}
	if sum.BiggestJump.DeltaMs < 29 || sum.BiggestJump.DeltaMs > 31 {
		t.Fatalf("delta: %v", sum.BiggestJump.DeltaMs)
	}
	if len(sum.Networks) != 3 || sum.Networks[0] != "本地" {
		t.Fatalf("networks: %#v", sum.Networks)
	}
}

func TestPlausibleDropsMisplacedBackbone(t *testing.T) {
	at := func(ttl int, lat, lon, rtt float64, country string) model.Hop {
		return model.Hop{TTL: ttl, RTTs: []float64{rtt}, Recv: 1, Sent: 1,
			Place: &model.Place{Located: true, Lat: lat, Lon: lon, Country: country}}
	}
	hops := []model.Hop{
		at(3, 23.1, 113.3, 41, "中国"),
		at(7, 39.9, 116.4, 64.9, "中国"),
		at(11, 50.1, 8.7, 108, "德国"),
		at(12, 33.7, -84.4, 137, "美国"),
		at(13, 22.3, 114.2, 126, "香港"),
		at(15, -36.8, 174.7, 154, "新西兰"),
		at(21, 1.35, 103.8, 178, "新加坡"),
	}
	keep := PlausibleTTLs(hops)
	for _, ttl := range []int{3, 7, 13, 21} {
		if !keep[ttl] {
			t.Fatalf("ttl %d should be kept: %v", ttl, keep)
		}
	}
	for _, ttl := range []int{11, 12, 15} {
		if keep[ttl] {
			t.Fatalf("ttl %d should be dropped: %v", ttl, keep)
		}
	}
	sum := Summarize("example.test", "192.0.2.42", "icmp", hops)
	want := []string{"中国", "香港", "新加坡"}
	if len(sum.Countries) != len(want) {
		t.Fatalf("countries: %#v", sum.Countries)
	}
	for i := range want {
		if sum.Countries[i] != want[i] {
			t.Fatalf("countries: %#v", sum.Countries)
		}
	}
}

func TestBiggestJumpIgnoresSlowRouterReply(t *testing.T) {
	hops := []model.Hop{
		{TTL: 1, RTTs: []float64{1}},
		{TTL: 2, RTTs: []float64{125}},
		{TTL: 3, RTTs: []float64{40}},
		{TTL: 4, RTTs: []float64{26}},
		{TTL: 5, RTTs: []float64{110}},
		{TTL: 6, RTTs: []float64{105}},
	}
	sum := Summarize("example.test", "192.0.2.42", "icmp", hops)
	j := sum.BiggestJump
	if j == nil || j.FromTTL != 4 || j.ToTTL != 5 {
		t.Fatalf("jump: %#v", j)
	}
	if j.DeltaMs < 78 || j.DeltaMs > 80 {
		t.Fatalf("delta: %v", j.DeltaMs)
	}
}
