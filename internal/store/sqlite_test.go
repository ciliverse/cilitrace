package store

import (
	"testing"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
)

func TestHistorySearchAndPagination(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	hops := []model.Hop{{TTL: 1, Timeout: true}, {TTL: 2, RTTs: []float64{4}}}
	for _, tr := range []Trace{
		{ID: "a", CreatedAt: at, Target: "Example.Test", Probe: "udp·socket", ResolvedIP: "192.0.2.1", Summary: &model.Summary{Protocol: "udp"}, Hops: hops},
		{ID: "b", CreatedAt: at.Add(time.Second), Target: "example.test", Probe: "traceroute", ResolvedIP: "192.0.2.2", Summary: &model.Summary{Protocol: "tcp", Locations: model.Locations{}}, Hops: hops},
		{ID: "c", CreatedAt: at.Add(time.Second), Target: "other.test", Error: "未能解析"},
	} {
		if err := s.Save(tr); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		query         string
		offset, total int
		id            string
	}{
		{"", 0, 3, "c"}, {"", 1, 3, "b"}, {"", 2, 3, "a"}, {"", 3, 3, ""},
		{"  EXAMPLE.TEST ", 0, 2, "b"}, {"example", 1, 2, "a"}, {"192.0.2.2", 0, 1, "b"},
		{"TCP", 0, 1, "b"}, {"udp", 0, 1, "a"}, {"%", 0, 0, ""}, {"_", 0, 0, ""},
	} {
		rows, total, err := s.History(tc.query, 1, tc.offset)
		if err != nil || total != tc.total || len(rows) > 1 {
			t.Fatalf("%+v returned %d/%d, err=%v", tc, len(rows), total, err)
		}
		if tc.id == "" {
			if len(rows) > 0 {
				t.Errorf("expected empty page for %+v", tc)
			}
			continue
		}
		if len(rows) != 1 || rows[0].ID != tc.id {
			t.Fatalf("wrong page for %+v: %+v", tc, rows)
		}
		row := rows[0]
		if row.ID != "c" && row.Count != 2 {
			t.Errorf("count=%d", row.Count)
		}
		if row.ID == "b" && len(row.Hops) != 0 {
			t.Error("modern list must skip full hop decoding")
		}
		if row.ID == "a" && len(row.Hops) != 2 {
			t.Error("legacy list must provide hops for location assessment")
		}
	}
	tr, err := s.Get("b")
	if err != nil || len(tr.Hops) != 2 {
		t.Fatalf("detail lost hops: %+v %v", tr, err)
	}
}

func TestLegacyLocationNull(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Save(Trace{ID: "legacy", Summary: &model.Summary{}, Hops: []model.Hop{{TTL: 1}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE traces SET summary_json = json_remove(summary_json, '$.locations')"); err != nil {
		t.Fatal(err)
	}
	rows, _, err := s.History("", 10, 0)
	if err != nil || len(rows) != 1 || len(rows[0].Hops) != 1 {
		t.Fatalf("old rows=%v err=%v", rows, err)
	}
}
