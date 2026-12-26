package geo

import (
	"net"
	"testing"
)

func TestIsPrivate(t *testing.T) {
	cases := map[string]bool{
		"10.1.2.3":     true,
		"172.16.0.1":   true,
		"172.31.255.1": true,
		"172.15.0.1":   false,
		"192.168.0.1":  true,
		"100.64.0.1":   true,
		"100.127.1.1":  true,
		"100.128.0.1":  false,
		"1.1.1.1":      false,
		"8.8.8.8":      false,
		"127.0.0.1":    true,
		"169.254.1.1":  true,
	}
	for raw, want := range cases {
		if got := IsPrivate(net.ParseIP(raw)); got != want {
			t.Errorf("%s: got %v want %v", raw, got, want)
		}
	}
}
