package geo

import (
	"testing"
	"time"

	"github.com/oschwald/maxminddb-golang"
)

func TestProviderFromMMDBMetadata(t *testing.T) {
	if database(nil) != nil {
		t.Fatal("missing database attributed")
	}
	for kind, want := range map[string]string{
		"DBIP-City-Lite":                      "dbip-lite",
		"DBIP-ASN-Lite (compat=GeoLite2-ASN)": "dbip-lite",
		"db-ip-asn-lite":                      "dbip-lite",
		"DBIP-City":                           "dbip",
		"GeoLite2-City":                       "geolite2",
		"GeoIP2-ASN":                          "geoip2",
		"My-IP-Lite (compat=GeoLite2-City)":   "custom",
		"":                                    "custom",
	} {
		reader := &maxminddb.Reader{}
		reader.Metadata.DatabaseType = kind
		if got := database(reader); got.Provider != want || got.Built != "" {
			t.Errorf("%q got %+v, want %q", kind, got, want)
		}
		reader.Metadata.BuildEpoch = uint(time.Date(2026, 11, 1, 23, 0, 0, 0, time.UTC).Unix())
		if got := database(reader); got.Built != "2026-11-01" {
			t.Errorf("wrong build date %+v", got)
		}
	}
}
