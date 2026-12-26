package geo

import (
	"net"
	"os"
	"testing"
)

func TestDBIPLookup(t *testing.T) {
	city := "../../data/dbip-city-lite.mmdb"
	asn := "../../data/dbip-asn-lite.mmdb"
	if _, err := os.Stat(city); err != nil {
		t.Skip("没有城市库")
	}
	m, err := Open(city, asn)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	p := m.Lookup(net.ParseIP("1.1.1.1"))
	t.Logf("%+v", p)
	if !p.Located || p.Lat == 0 && p.Lon == 0 {
		t.Fatalf("1.1.1.1 没有坐标: %+v", p)
	}
	if p.ASN == "" {
		t.Fatalf("1.1.1.1 没有 ASN: %+v", p)
	}
}
