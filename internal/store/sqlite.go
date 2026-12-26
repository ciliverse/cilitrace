package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
	_ "modernc.org/sqlite"
)

type Trace struct {
	ID         string         `json:"id"`
	Target     string         `json:"target"`
	ResolvedIP string         `json:"resolvedIp"`
	Probe      string         `json:"probe"`
	CreatedAt  time.Time      `json:"createdAt"`
	Error      string         `json:"error,omitempty"`
	Summary    *model.Summary `json:"summary,omitempty"`
	Hops       []model.Hop    `json:"hops"`
}

type Store struct {
	db *sql.DB
}

func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS traces (
			id TEXT PRIMARY KEY,
			target TEXT NOT NULL,
			resolved_ip TEXT,
			probe TEXT,
			created_at TEXT NOT NULL,
			error TEXT,
			summary_json TEXT,
			hops_json TEXT
		);
		CREATE INDEX IF NOT EXISTS traces_created_at ON traces(created_at DESC)`); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) Save(tr Trace) error {
	hops, err := json.Marshal(tr.Hops)
	if err != nil {
		return err
	}
	var summary []byte
	if tr.Summary != nil {
		summary, err = json.Marshal(tr.Summary)
		if err != nil {
			return err
		}
	}
	_, err = s.db.Exec(`
		INSERT INTO traces (id, target, resolved_ip, probe, created_at, error, summary_json, hops_json)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			resolved_ip = excluded.resolved_ip,
			probe = excluded.probe,
			error = excluded.error,
			summary_json = excluded.summary_json,
			hops_json = excluded.hops_json`,
		tr.ID, tr.Target, tr.ResolvedIP, tr.Probe, tr.CreatedAt.UTC().Format(time.RFC3339Nano),
		tr.Error, string(summary), string(hops),
	)
	return err
}

func (s *Store) Get(id string) (Trace, error) {
	row := s.db.QueryRow(`SELECT id, target, resolved_ip, probe, created_at, error, summary_json, hops_json FROM traces WHERE id = ?`, id)
	tr, err := scan(row)
	if err == sql.ErrNoRows {
		return Trace{}, fmt.Errorf("找不到这次追踪")
	}
	return tr, err
}

func (s *Store) Delete(id string) error {
	res, err := s.db.Exec(`DELETE FROM traces WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("找不到这次追踪")
	}
	return nil
}

func (s *Store) Clear() (int64, error) {
	res, err := s.db.Exec(`DELETE FROM traces`)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

type Brief struct {
	Trace
	Count int
}

// 历史列表只读取摘要和跳数。旧记录缺少定位判定，额外取出跳表以便按新规则展示。
func (s *Store) History(query string, limit, offset int) ([]Brief, int, error) {
	filter := ""
	var args []any
	if q := strings.TrimSpace(query); q != "" {
		filter = ` WHERE instr(lower(target || ' ' || ifnull(resolved_ip, '') || ' ' || ifnull(probe, '') ||
			' ' || ifnull(json_extract(nullif(summary_json,''), '$.protocol'),'')), lower(?)) > 0`
		args = append(args, q)
	}
	var total int
	if err := s.db.QueryRow("SELECT count(*) FROM traces"+filter, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(`SELECT id, target, resolved_ip, probe, created_at, error, summary_json,
		CASE WHEN json_type(nullif(summary_json,''), '$.locations') = 'object' THEN '' ELSE hops_json END,
		coalesce(json_array_length(hops_json), 0)
		FROM traces`+filter+` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var out []Brief
	for rows.Next() {
		var count int
		tr, err := scan(rows, &count)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, Brief{Trace: tr, Count: count})
	}
	return out, total, rows.Err()
}

type scanner interface {
	Scan(dest ...any) error
}

func scan(row scanner, extra ...any) (Trace, error) {
	var tr Trace
	var created string
	var resolved, probeName, errText, summary, hops sql.NullString
	dest := []any{&tr.ID, &tr.Target, &resolved, &probeName, &created, &errText, &summary, &hops}
	if err := row.Scan(append(dest, extra...)...); err != nil {
		return Trace{}, err
	}
	tr.ResolvedIP = resolved.String
	tr.Probe = probeName.String
	tr.Error = errText.String
	tr.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
	if summary.String != "" && summary.String != "null" {
		var sum model.Summary
		if err := json.Unmarshal([]byte(summary.String), &sum); err != nil {
			return Trace{}, err
		}
		tr.Summary = &sum
	}
	if hops.String != "" {
		if err := json.Unmarshal([]byte(hops.String), &tr.Hops); err != nil {
			return Trace{}, err
		}
	}
	if tr.Hops == nil {
		tr.Hops = []model.Hop{}
	}
	return tr, nil
}
