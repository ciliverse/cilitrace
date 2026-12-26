package geo

import (
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/oschwald/maxminddb-golang"
)

type MMDB struct {
	city *maxminddb.Reader
	asn  *maxminddb.Reader
}

func database(r *maxminddb.Reader) *model.Database {
	if r == nil {
		return nil
	}
	// DB-IP ASN 的类型中也可能带有 "(compat=GeoLite2-ASN)"，按主类型判断。
	name, _, _ := strings.Cut(strings.ToUpper(r.Metadata.DatabaseType), " ")
	d := &model.Database{Provider: "custom"}
	switch {
	case strings.HasPrefix(name, "DBIP-") || strings.HasPrefix(name, "DB-IP-"):
		d.Provider = "dbip"
		if strings.HasSuffix(name, "-LITE") {
			d.Provider = "dbip-lite"
		}
	case strings.HasPrefix(name, "GEOLITE2-"):
		d.Provider = "geolite2"
	case strings.HasPrefix(name, "GEOIP2-"):
		d.Provider = "geoip2"
	}
	if r.Metadata.BuildEpoch > 0 {
		d.Built = time.Unix(int64(r.Metadata.BuildEpoch), 0).UTC().Format(time.DateOnly)
	}
	return d
}

func (m *MMDB) Sources() model.DataSources {
	return model.DataSources{City: database(m.city), ASN: database(m.asn)}
}

func Open(cityPath, asnPath string) (*MMDB, error) {
	m := &MMDB{}
	if cityPath != "" {
		r, err := maxminddb.Open(cityPath)
		if err != nil {
			return nil, fmt.Errorf("打开城市库 %s：%w", cityPath, err)
		}
		m.city = r
	}
	if asnPath != "" {
		r, err := maxminddb.Open(asnPath)
		if err != nil {
			if m.city != nil {
				m.city.Close()
			}
			return nil, fmt.Errorf("打开 ASN 库 %s：%w", asnPath, err)
		}
		m.asn = r
	}
	if m.city == nil && m.asn == nil {
		return nil, fmt.Errorf("没有可用的 MMDB")
	}
	return m, nil
}

func (m *MMDB) Close() {
	if m == nil {
		return
	}
	if m.city != nil {
		m.city.Close()
	}
	if m.asn != nil {
		m.asn.Close()
	}
}

type cityRecord struct {
	Country struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"country"`
	City struct {
		Names map[string]string `maxminddb:"names"`
	} `maxminddb:"city"`
	Location struct {
		Latitude  *float64 `maxminddb:"latitude"`
		Longitude *float64 `maxminddb:"longitude"`
	} `maxminddb:"location"`
}

type asnRecord struct {
	Number uint   `maxminddb:"autonomous_system_number"`
	Org    string `maxminddb:"autonomous_system_organization"`
	ASN    string `maxminddb:"asn"`
	Name   string `maxminddb:"organization"`
}

func (m *MMDB) Lookup(ip net.IP) Place {
	if ip == nil {
		return Place{}
	}
	if IsPrivate(ip) {
		return Place{Local: true}
	}
	if IsReserved(ip) {
		return Place{}
	}
	place := Place{}
	if m.city != nil {
		var rec cityRecord
		if err := m.city.Lookup(ip, &rec); err == nil {
			place.Country = pickName(rec.Country.Names)
			place.City = pickName(rec.City.Names)
			if en := rec.Country.Names["en"]; en != place.Country {
				place.CountryEN = en
			}
			if en := rec.City.Names["en"]; en != place.City {
				place.CityEN = en
			}
			if lat, lon := rec.Location.Latitude, rec.Location.Longitude; lat != nil && lon != nil &&
				*lat >= -90 && *lat <= 90 && *lon >= -180 && *lon <= 180 && (*lat != 0 || *lon != 0) {
				place.Lat = *lat
				place.Lon = *lon
				place.Located = true
			}
		}
	}
	if m.asn != nil {
		var rec asnRecord
		if err := m.asn.Lookup(ip, &rec); err == nil {
			switch {
			case rec.Number != 0:
				place.ASN = fmt.Sprintf("AS%d", rec.Number)
			case rec.ASN != "":
				place.ASN = rec.ASN
			}
			if rec.Org != "" {
				place.Org = rec.Org
			} else {
				place.Org = rec.Name
			}
		}
	}
	return place
}

func pickName(names map[string]string) string {
	if names["zh-CN"] != "" {
		return names["zh-CN"]
	}
	return names["en"]
}
