package probe

import (
	"slices"
	"testing"
	"time"
)

func TestParseTracerouteMultipleResponders(t *testing.T) {
	hop, ok := ParseTracerouteLine(" 7  192.0.2.8  2.4 ms  192.0.2.9  2.5 ms  192.0.2.8  2.6 ms", 3)
	if !ok || hop.Recv != 3 || hop.Sent != 3 || !slices.Equal(hop.Responders, []string{"192.0.2.8", "192.0.2.9"}) {
		t.Fatalf("multiple responders: %+v", hop)
	}
	hop, ok = ParseTracerouteLine(" 8  192.0.2.8  2.4 ms  *  192.0.2.8  2.6 ms", 0)
	if !ok || hop.Recv != 2 || hop.Sent != 3 || len(hop.Responders) != 0 {
		t.Fatalf("repeated address: %+v", hop)
	}
}

func TestParseTracerouteLine(t *testing.T) {
	blocked, ok := ParseTracerouteLine(" 9  192.0.2.1  45.6 ms !X", 1)
	if !ok || blocked.Note != "!X" {
		t.Fatalf("unreachable marker lost: %+v", blocked)
	}
	hop, ok := ParseTracerouteLine(" 1  192.0.2.1  0.5 ms  0.6 ms  0.4 ms", 3)
	if !ok || hop.IP.String() != "192.0.2.1" || hop.Recv != 3 || hop.TTL != 1 {
		t.Fatalf("answered hop: %+v ok=%v", hop, ok)
	}
	star, ok := ParseTracerouteLine(" 2  * * *", 3)
	if !ok || star.IP != nil || star.Recv != 0 || star.TTL != 2 {
		t.Fatalf("star hop: %+v", star)
	}
	mixed, ok := ParseTracerouteLine(" 3  gw.example (192.0.2.3)  12.5 ms *  9 ms", 3)
	if !ok || mixed.IP.String() != "192.0.2.3" || mixed.Recv != 2 {
		t.Fatalf("mixed hop: %+v", mixed)
	}
	if mixed.RTTs[0] < 12*time.Millisecond || mixed.RTTs[0] > 13*time.Millisecond {
		t.Fatalf("rtt = %s", mixed.RTTs[0])
	}
	if _, ok := ParseTracerouteLine("traceroute to 1.1.1.1 (1.1.1.1), 20 hops max", 3); ok {
		t.Fatal("header should not be a hop")
	}
}
