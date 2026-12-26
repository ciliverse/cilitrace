package main

import (
	"cmp"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/ciliverse/cilitrace/internal/api"
	"github.com/ciliverse/cilitrace/internal/geo"
	"github.com/ciliverse/cilitrace/internal/locale"
	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/probe"
	"github.com/ciliverse/cilitrace/internal/resolve"
	"github.com/ciliverse/cilitrace/internal/store"
	"github.com/ciliverse/cilitrace/internal/trace"
)

// CLI localization is independent of the browser language.
func useEnglish() bool {
	lang := cmp.Or(os.Getenv("CILITRACE_LANG"), os.Getenv("LC_ALL"), os.Getenv("LC_MESSAGES"), os.Getenv("LANG"), "zh")
	return !strings.HasPrefix(strings.ToLower(lang), "zh")
}

func tr(zh, en string) string {
	if useEnglish() {
		return en
	}
	return zh
}

func message(msg string) string {
	if useEnglish() {
		return locale.English(msg)
	}
	return msg
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "trace":
		os.Exit(runTrace(os.Args[2:]))
	case "serve":
		os.Exit(runServe(os.Args[2:]))
	case "-h", "--help", "help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, tr("未知命令 %q\n", "Unknown command %q\n"), os.Args[1])
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, tr(`cilitrace 从本机追踪一个网址或 IP

用法:
  cilitrace trace [-p icmp|udp|tcp] [-port N] [-m 跳数] [-q 次数] [-json] <网址或IP>
  cilitrace serve [--addr 127.0.0.1:8787]

环境变量:
  CILITRACE_CITY_MMDB  城市库路径，默认 data/dbip-city-lite.mmdb
  CILITRACE_ASN_MMDB   ASN 库路径，默认 data/dbip-asn-lite.mmdb
  CILITRACE_PROBE      设为 traceroute 时只用系统 traceroute
  CILITRACE_LANG       命令行语言，zh 或 en
`, `cilitrace traces the route from this device to a domain or IPv4 address.

Usage
  cilitrace trace [-p icmp|udp|tcp] [-port N] [-m hops] [-q probes] [-json] <host or IPv4>
  cilitrace serve [--addr 127.0.0.1:8787]

Environment
  CILITRACE_CITY_MMDB  Path to the city database, e.g. data/dbip-city-lite.mmdb
  CILITRACE_ASN_MMDB   Path to the ASN database, e.g. data/dbip-asn-lite.mmdb
  CILITRACE_PROBE      Set to traceroute to use only the system traceroute command
  CILITRACE_LANG       CLI language, en or zh
`))
}

func runTrace(args []string) int {
	fs := flag.NewFlagSet("trace", flag.ContinueOnError)
	asJSON := fs.Bool("json", false, tr("输出 JSON 事件", "Write JSON events"))
	proto := fs.String("p", "icmp", tr("探测协议：icmp、udp、tcp", "Protocol (icmp, udp, tcp)"))
	port := fs.Int("port", 0, tr("目标端口，tcp 默认 443，udp 默认 33434", "Destination port (TCP 443, UDP 33434 by default)"))
	maxHops := fs.Int("m", 0, tr("最大跳数，默认 30", "Hop limit (default 30)"))
	queries := fs.Int("q", 0, tr("每跳探测次数，默认 3", "Probes per hop (default 3)"))
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() != 1 {
		usage()
		return 2
	}
	eng := newEngine()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	sess, err := eng.Start(ctx, fs.Arg(0), probe.Options{Protocol: *proto, Port: *port, MaxHops: *maxHops, Queries: *queries})
	if err != nil {
		fmt.Fprintln(os.Stderr, message(err.Error()))
		return 1
	}
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	if !*asJSON {
		fmt.Fprintln(w, tr("跳\t地址\t主机名\tRTT\t位置", "Hop\tIP address\tHostname\tRTT\tLocation"))
	}
	enc := json.NewEncoder(os.Stdout)
	events, unsubscribe := sess.Subscribe()
	defer unsubscribe()
	for ev := range events {
		if *asJSON {
			_ = enc.Encode(ev)
			continue
		}
		switch ev.Type {
		case "hop":
			h := ev.Hop
			place := tr("未定位", "Unknown")
			if h.Timeout {
				place = "*"
			} else if h.Private {
				place = tr("本地", "Local")
			} else if h.Place != nil && (h.Place.City != "" || h.Place.Country != "") {
				place = joinPlace(h.Place)
			}
			if h.Note != "" {
				place += " " + h.Note
			}
			fmt.Fprintf(w, "%d\t%s\t%s\t%s\t%s\n", h.TTL, dash(h.IP), dash(h.Hostname), formatRTTs(h), place)
			w.Flush()
		case "done":
			w.Flush()
			printSummary(ev.Summary)
		case "error":
			fmt.Fprintln(os.Stderr, message(ev.Error))
			return 1
		}
	}
	return 0
}

func runServe(args []string) int {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	addr := fs.String("addr", "127.0.0.1:8787", tr("监听地址", "Listen address"))
	dbPath := fs.String("db", "data/cilitrace.db", tr("SQLite 路径", "Path to the SQLite database"))
	webDir := fs.String("web", "web/dist", tr("前端构建目录，没有则只提供 API", "Built web directory, or serve the API only if missing"))
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if err := os.MkdirAll(filepath.Dir(*dbPath), 0o755); err != nil {
		log.Fatal(err)
	}
	st, err := store.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	defer st.Close()
	srv := &http.Server{
		Addr:              *addr,
		Handler:           api.New(newEngine(), st, *webDir).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, os.Interrupt)
		<-sig
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()
	log.Printf(tr("cilitrace 监听 http://%s", "CiliTrace listening on http://%s"), *addr)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
	return 0
}

func newEngine() *trace.Engine {
	loc := openGeo()
	return &trace.Engine{
		Resolver: resolve.System{LookupTimeout: 400 * time.Millisecond},
		Locator:  loc,
		Options:  probe.Options{Protocol: probe.ICMPProto, MaxHops: 30, Queries: 3, Timeout: time.Second},
	}
}

func openGeo() geo.Locator {
	city := firstFile(os.Getenv("CILITRACE_CITY_MMDB"), "data/GeoLite2-City.mmdb", "data/dbip-city-lite.mmdb")
	asn := firstFile(os.Getenv("CILITRACE_ASN_MMDB"), "data/GeoLite2-ASN.mmdb", "data/dbip-asn-lite.mmdb")
	if city == "" && asn == "" {
		log.Print(tr("没有找到 MMDB，公网地址会显示为未定位", "No MMDB found. Public IPs will have no location data."))
		return geo.Empty{}
	}
	m, err := geo.Open(city, asn)
	if err != nil {
		log.Printf(tr("地址库不可用：%s", "IP database unavailable. %s"), message(err.Error()))
		return geo.Empty{}
	}
	return m
}

func firstFile(paths ...string) string {
	for _, p := range paths {
		if p == "" {
			continue
		}
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

func formatRTTs(h *model.Hop) string {
	if h == nil || h.Timeout || len(h.RTTs) == 0 {
		return "*"
	}
	out := ""
	for i, r := range h.RTTs {
		if i > 0 {
			out += " "
		}
		out += fmt.Sprintf("%.1f", r)
	}
	return out + " ms"
}

func joinPlace(p *model.Place) string {
	s, country := p.City, p.Country
	if useEnglish() {
		s = cmp.Or(p.CityEN, s)
		country = cmp.Or(p.CountryEN, country)
	}
	if country != "" {
		if s != "" {
			s += ", "
		}
		s += country
	}
	if p.ASN != "" {
		s += " " + p.ASN
	}
	return s
}

func dash(s string) string {
	if s == "" {
		return "*"
	}
	return s
}

func printSummary(s *model.Summary) {
	if s == nil {
		return
	}
	method := s.Probe
	if s.Port > 0 {
		method = fmt.Sprintf(tr("%s，端口 %d", "%s, port %d"), method, s.Port)
	}
	fmt.Printf(tr("\n目标 %s -> %s（%s）\n", "\nTarget %s -> %s (%s)\n"), s.Target, s.ResolvedIP, method)
	countries, networks := s.Countries, s.Networks
	if useEnglish() {
		if len(s.CountriesEN) > 0 {
			countries = s.CountriesEN
		}
		networks = append([]string(nil), networks...)
		for i, name := range networks {
			if name == "本地" {
				networks[i] = "Local"
			}
		}
	}
	fmt.Printf(tr("国家和地区　%s\n", "Countries and regions   %s\n"), joinOr(countries, tr("没有定位到国家", "None identified")))
	fmt.Printf(tr("网络　%s\n", "Networks   %s\n"), joinOr(networks, tr("没有识别到网络", "None identified")))
	if jump := s.BiggestJump; jump != nil {
		fmt.Printf(tr("延迟跳变最大　第 %d 跳到第 %d 跳，%.1f ms\n", "Largest latency rise   Hop %d to hop %d, %.1f ms\n"), jump.FromTTL, jump.ToTTL, jump.DeltaMs)
	}
	if s.Sources != nil {
		seen := make(map[string]bool)
		for _, db := range []*model.Database{s.Sources.City, s.Sources.ASN} {
			if db == nil || seen[db.Provider] {
				continue
			}
			seen[db.Provider] = true
			switch db.Provider {
			case "dbip-lite":
				fmt.Println("IP Geolocation by DB-IP · https://db-ip.com · DB-IP Lite · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/")
			case "dbip":
				fmt.Println("IP Geolocation by DB-IP · https://db-ip.com")
			case "geolite2":
				fmt.Println("This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com.")
			case "geoip2":
				fmt.Println("MaxMind GeoIP2 · https://www.maxmind.com")
			case "custom":
				fmt.Println(tr("自定义 MMDB，请查阅数据提供方的许可条款。", "Custom MMDB. Check the data provider's license."))
			}
		}
	}
}

func joinOr(items []string, empty string) string {
	if len(items) == 0 {
		return empty
	}
	out := items[0]
	for _, it := range items[1:] {
		out += " → " + it
	}
	return out
}
