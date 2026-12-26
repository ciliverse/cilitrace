package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/store"
	"github.com/ciliverse/cilitrace/internal/trace"
)

func memoryStore(t *testing.T) *store.Store {
	t.Helper()
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func getJSON(t *testing.T, handler http.Handler, path string, target any) {
	t.Helper()
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/traces"+path, nil))
	if w.Code != 200 {
		t.Fatalf("GET %s: %s", path, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), target); err != nil {
		t.Fatal(err)
	}
}

func decodeEvents(t *testing.T, raw string) []model.Event {
	t.Helper()
	var events []model.Event
	for _, line := range strings.Split(raw, "\n") {
		if body, ok := strings.CutPrefix(line, "data:"); ok {
			var ev model.Event
			if err := json.Unmarshal([]byte(body), &ev); err != nil {
				t.Fatal(err)
			}
			events = append(events, ev)
		}
	}
	return events
}

func TestLegacySummaryAndSSEAgreeWithoutMutatingHistory(t *testing.T) {
	st := memoryStore(t)
	tr := store.Trace{
		ID: "legacy", Target: "example.test", Probe: "udp·socket", ResolvedIP: "192.0.2.99", CreatedAt: time.Now(),
		Summary: &model.Summary{Protocol: "udp", Port: 33434, Rounds: 8, Continuous: true, Countries: []string{"新加坡", "美国"}},
		Hops: []model.Hop{
			{TTL: 1, IP: "1.1.1.1", Recv: 1, Sent: 1, RTTs: []float64{70}, Place: &model.Place{Located: true, Country: "新加坡", Lat: 1.35, Lon: 103.82}},
			{TTL: 2, IP: "1.1.1.2", Recv: 1, Sent: 1, RTTs: []float64{71}, Place: &model.Place{Located: true, Country: "新加坡", Lat: 1.32, Lon: 103.84}},
			{TTL: 3, IP: "1.1.1.3", Recv: 1, Sent: 1, RTTs: []float64{72}, Place: &model.Place{Located: true, Country: "美国", Lat: 36, Lon: -96}},
			{TTL: 4, Timeout: true, Sent: 1, RTTs: []float64{}},
		},
	}
	if err := st.Save(tr); err != nil {
		t.Fatal(err)
	}
	h := New(nil, st, "").Handler()
	var detail store.Trace
	getJSON(t, h, "/legacy", &detail)
	sum := detail.Summary
	if sum == nil || sum.Locations[1].Status != "mapped" || sum.Locations[2].Status != "mapped" || sum.Locations[3].Status != "distance" || !reflect.DeepEqual(sum.Countries, []string{"新加坡"}) {
		t.Fatalf("bad assessment %+v", sum)
	}
	if sum.Sources != nil {
		t.Fatalf("legacy record incorrectly attributed %+v", sum.Sources)
	}
	if !sum.Continuous || sum.Rounds != 8 || sum.Port != 33434 || !detail.CreatedAt.Equal(tr.CreatedAt) || !reflect.DeepEqual(detail.Hops, tr.Hops) {
		t.Fatal("lost source data or settings")
	}
	var page struct {
		Total  int
		Traces []struct {
			ID      string
			Hops    int
			Summary model.Summary
		}
	}
	getJSON(t, h, "?q=UDP&offset=-5&limit=1", &page)
	if page.Total != 1 || len(page.Traces) != 1 || page.Traces[0].Hops != 4 || page.Traces[0].Summary.Locations != nil || !reflect.DeepEqual(page.Traces[0].Summary.Countries, sum.Countries) {
		t.Fatalf("bad list %+v", page)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/traces/legacy/events", nil))
	events := decodeEvents(t, w.Body.String())
	if !strings.HasPrefix(w.Header().Get("Content-Type"), "text/event-stream") || len(events) != 5 {
		t.Fatal(w.Body.String())
	}
	for i, ev := range events[:4] {
		if ev.Type != "hop" || ev.Hop.TTL != i+1 || ev.ResolvedIP != tr.ResolvedIP || !reflect.DeepEqual(ev.Locations, sum.Locations) {
			t.Fatalf("bad replay %+v", ev)
		}
	}
	if events[4].Type != "done" || !reflect.DeepEqual(events[4].Summary, sum) {
		t.Fatalf("wrong terminal event %+v", events[4])
	}
	stored, err := st.Get(tr.ID)
	if err != nil || !reflect.DeepEqual(stored.Summary, tr.Summary) {
		t.Fatalf("history rewritten %+v err=%v", stored.Summary, err)
	}
}

// 让解析阻塞到 SSE 已订阅，验证进行中的快照和完成后的历史顺序，全程不会发送探测包。
type heldResolver struct{ release chan struct{} }

func (r heldResolver) Resolve(ctx context.Context, _ string) (net.IP, error) {
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-r.release:
		return nil, errors.New("测试解析失败")
	}
}
func (heldResolver) LookupHostname(context.Context, net.IP) string { return "" }

func TestActiveSnapshotAndHistoryAvailableAtTerminalEvent(t *testing.T) {
	st := memoryStore(t)
	r := heldResolver{make(chan struct{})}
	loc := sourceLocator{data: model.DataSources{ASN: &model.Database{Provider: "dbip-lite", Built: "2026-11-01"}}}
	s := New(&trace.Engine{Resolver: r, Locator: loc}, st, "")
	h := s.Handler()
	ts := httptest.NewServer(h)
	defer ts.Close()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("POST", "/api/v1/traces", strings.NewReader(`{"target":"example.test","continuous":true,"maxHops":20,"protocol":"udp"}`)))
	var result struct {
		ID      string
		Sources model.DataSources
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.ID == "" {
		t.Fatal(rec.Body.String())
	}
	if !reflect.DeepEqual(result.Sources, loc.data) {
		t.Fatalf("missing sources in start response %+v", result)
	}
	var current struct {
		Done    bool
		Summary *model.Summary
		Hops    []model.Hop
	}
	getJSON(t, h, "/"+result.ID, &current)
	if current.Done || current.Hops == nil || current.Summary == nil || current.Summary.MaxHops != 20 || current.Summary.Protocol != "udp" || !current.Summary.Continuous {
		t.Fatalf("bad snapshot %+v", current)
	}
	if !reflect.DeepEqual(current.Summary.Sources, &loc.data) {
		t.Fatal("wrong live sources")
	}
	client := ts.Client()
	client.Timeout = 3 * time.Second
	stream, err := client.Get(ts.URL + "/api/v1/traces/" + result.ID + "/events")
	close(r.release)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	raw, err := io.ReadAll(stream.Body)
	if err != nil {
		t.Fatal(err)
	}
	events := decodeEvents(t, string(raw))
	if len(events) != 1 || events[0].Type != "error" || events[0].Error != "测试解析失败" {
		t.Fatalf("events %s", raw)
	}
	if events[0].ErrorEN == "" {
		t.Fatal("missing English error in SSE")
	}
	saved, err := st.Get(result.ID)
	if err != nil || saved.Error != events[0].Error || saved.Summary.Protocol != "udp" {
		t.Fatalf("missing committed history %+v err=%v", saved, err)
	}
	getJSON(t, h, "/"+result.ID, &current)
	if !reflect.DeepEqual(current.Summary.Sources, &loc.data) {
		t.Fatal("missing historical sources")
	}
	if !current.Done {
		t.Fatal("completed record still live")
	}
}

type sourceLocator struct{ data model.DataSources }

func (l sourceLocator) Lookup(net.IP) model.Place  { return model.Place{} }
func (l sourceLocator) Sources() model.DataSources { return l.data }

func TestHistoryKeepsSourceSeparateFromCurrentSetup(t *testing.T) {
	st := memoryStore(t)
	previous := model.DataSources{City: &model.Database{Provider: "geolite2", Built: "2026-09-01"}}
	current := model.DataSources{City: &model.Database{Provider: "dbip-lite", Built: "2026-11-01"}}
	loc := sourceLocator{current}
	h := New(&trace.Engine{Locator: loc}, st, "").Handler()
	for id, src := range map[string]*model.DataSources{"saved": &previous, "empty": {}, "legacy": nil} {
		tr := store.Trace{
			ID: id, CreatedAt: time.Now(), Target: "example.test", Probe: "udp",
			Hops:    []model.Hop{{TTL: 1, IP: "1.1.1.1", Recv: 1, Sent: 1, RTTs: []float64{30}, Place: &model.Place{Country: "中国", CountryEN: "China", City: "北京", CityEN: "Beijing", Located: true, Lat: 39.9, Lon: 116.4}}},
			Summary: &model.Summary{Sources: src},
		}
		if err := st.Save(tr); err != nil {
			t.Fatal(err)
		}
		var detail store.Trace
		getJSON(t, h, "/"+id, &detail)
		if detail.Summary == nil || !reflect.DeepEqual(detail.Summary.Sources, src) || !reflect.DeepEqual(detail.Summary.CountriesEN, []string{"China"}) || detail.Hops[0].Place.CityEN != "Beijing" {
			t.Fatalf("lost source or names for %s: %+v", id, detail)
		}
	}
	var health struct{ Sources model.DataSources }
	var brief struct {
		Sources model.DataSources
		Traces  []struct {
			ID      string
			Summary model.Summary
		}
	}
	getJSON(t, h, "", &brief)
	if !reflect.DeepEqual(brief.Sources, current) || len(brief.Traces) != 3 {
		t.Fatalf("wrong active database %+v", brief)
	}
	for _, item := range brief.Traces {
		if item.ID == "empty" && (item.Summary.Sources == nil || item.Summary.Sources.City != nil) {
			t.Fatal("no database must be recorded explicitly")
		}
		if item.ID == "legacy" && item.Summary.Sources != nil {
			t.Fatal("invented legacy provider")
		}
		if item.ID == "saved" && !reflect.DeepEqual(item.Summary.Sources, &previous) {
			t.Fatal("record misattributed to current database")
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/health", nil))
	if err := json.Unmarshal(w.Body.Bytes(), &health); err != nil || !reflect.DeepEqual(health.Sources, current) {
		t.Fatal(w.Body.String())
	}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/traces", strings.NewReader(`{"target":"example.test","maxHops":65}`)))
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "The hop limit is 64.") {
		t.Fatal(w.Body.String())
	}
}
