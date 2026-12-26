package api

import (
	"context"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ciliverse/cilitrace/internal/locale"
	"github.com/ciliverse/cilitrace/internal/model"
	"github.com/ciliverse/cilitrace/internal/probe"
	"github.com/ciliverse/cilitrace/internal/store"
	"github.com/ciliverse/cilitrace/internal/trace"
	"github.com/gin-gonic/gin"
)

type Server struct {
	Engine *trace.Engine
	Store  *store.Store
	WebDir string

	mu       sync.Mutex
	sessions map[string]*run
}

type run struct {
	*trace.Session
	cancel  context.CancelFunc
	saved   chan struct{}
	saveErr error
}

func New(engine *trace.Engine, st *store.Store, webDir string) *Server {
	return &Server{
		Engine:   engine,
		Store:    st,
		WebDir:   webDir,
		sessions: map[string]*run{},
	}
}

func (s *Server) Handler() http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	r.GET("/api/v1/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true, "schema": model.Schema, "sources": s.Engine.Sources()})
	})
	r.POST("/api/v1/traces", s.start)
	r.GET("/api/v1/traces", s.list)
	r.DELETE("/api/v1/traces", s.clear)
	r.GET("/api/v1/traces/:id", s.get)
	r.DELETE("/api/v1/traces/:id", s.remove)
	r.GET("/api/v1/traces/:id/events", s.events)
	r.POST("/api/v1/traces/:id/cancel", s.cancel)
	if s.WebDir != "" {
		if st, err := os.Stat(s.WebDir); err == nil && st.IsDir() {
			r.Static("/assets", filepath.Join(s.WebDir, "assets"))
			r.StaticFile("/", filepath.Join(s.WebDir, "index.html"))
			r.NoRoute(func(c *gin.Context) {
				if len(c.Request.URL.Path) >= 4 && c.Request.URL.Path[:4] == "/api" {
					c.Status(http.StatusNotFound)
					return
				}
				c.File(filepath.Join(s.WebDir, "index.html"))
			})
		}
	}
	return r
}

type startBody struct {
	Target     string `json:"target"`
	Protocol   string `json:"protocol"`
	Port       int    `json:"port"`
	MaxHops    int    `json:"maxHops"`
	Queries    int    `json:"queries"`
	Continuous bool   `json:"continuous"`
}

func respondError(c *gin.Context, status int, message string) {
	c.JSON(status, gin.H{"error": message, "errorEn": locale.English(message)})
}

func (s *Server) start(c *gin.Context) {
	var body startBody
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Target) == "" {
		respondError(c, http.StatusBadRequest, "请填写网址或 IP")
		return
	}
	limit := 90 * time.Second
	if body.Continuous {
		limit = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	sess, err := s.Engine.Start(ctx, strings.TrimSpace(body.Target), probe.Options{
		Protocol:   strings.ToLower(body.Protocol),
		Port:       body.Port,
		MaxHops:    body.MaxHops,
		Queries:    body.Queries,
		Continuous: body.Continuous,
	})
	if err != nil {
		cancel()
		respondError(c, http.StatusBadRequest, err.Error())
		return
	}
	active := &run{Session: sess, cancel: cancel, saved: make(chan struct{})}
	s.mu.Lock()
	s.sessions[sess.ID] = active
	s.mu.Unlock()
	go s.persist(active)
	c.JSON(http.StatusOK, gin.H{"id": sess.ID, "schema": model.Schema, "sources": sess.Sources})
}

func (s *Server) cancel(c *gin.Context) {
	id := c.Param("id")
	s.mu.Lock()
	active := s.sessions[id]
	s.mu.Unlock()
	if active == nil {
		respondError(c, http.StatusNotFound, "这次追踪已经结束或不存在")
		return
	}
	active.cancel()
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// 运行中的追踪尚无最终摘要。保留实际设置和当前落点，刷新页面即可继续订阅。
func (sess *run) snapshot() (store.Trace, bool) {
	hops, summary, errText, done, resolved, probeName := sess.Snapshot()
	if summary == nil {
		sum := trace.Summarize(sess.Target, resolved, probeName, hops)
		sum.Protocol, sum.Port = sess.Options.Protocol, sess.Options.Port
		sum.MaxHops, sum.Queries = sess.Options.MaxHops, sess.Options.Queries
		sum.Continuous = sess.Options.Continuous
		sum.Sources = &sess.Sources
		summary = &sum
	}
	if hops == nil {
		hops = []model.Hop{}
	}
	return store.Trace{
		ID:         sess.ID,
		Target:     sess.Target,
		ResolvedIP: resolved,
		Probe:      probeName,
		CreatedAt:  sess.Started,
		Error:      errText,
		Summary:    summary,
		Hops:       hops,
	}, done
}

func (s *Server) persist(sess *run) {
	defer sess.cancel()
	defer close(sess.saved)
	<-sess.Done()
	tr, _ := sess.snapshot()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sessions[sess.ID] != sess {
		return
	}
	sess.saveErr = s.Store.Save(tr)
	if sess.saveErr != nil {
		log.Printf("保存追踪 %s 失败：%v", sess.ID, sess.saveErr)
		// 写入失败时暂留内存，用户仍可导出结果。
		time.AfterFunc(10*time.Minute, func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.sessions[sess.ID] == sess {
				delete(s.sessions, sess.ID)
			}
		})
		return
	}
	// 已完成的追踪直接从 SQLite 重放，无需再持有整套事件快照。
	delete(s.sessions, sess.ID)
}

func (s *Server) events(c *gin.Context) {
	id := c.Param("id")
	s.mu.Lock()
	sess := s.sessions[id]
	s.mu.Unlock()
	if sess == nil {
		tr, err := s.Store.Get(id)
		if err != nil {
			respondError(c, http.StatusNotFound, err.Error())
			return
		}
		refreshSummary(&tr)
		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Header("Connection", "keep-alive")
		for i := range tr.Hops {
			ev := model.NewEvent("hop", id)
			h := tr.Hops[i]
			ev.Hop = &h
			ev.ResolvedIP = tr.ResolvedIP
			if tr.Summary != nil {
				ev.Locations = tr.Summary.Locations
			}
			c.SSEvent("hop", ev)
		}
		if tr.Error != "" {
			ev := model.NewEvent("error", id)
			ev.Error = tr.Error
			ev.ErrorEN = locale.English(tr.Error)
			c.SSEvent("error", ev)
		} else {
			ev := model.NewEvent("done", id)
			ev.Summary = tr.Summary
			c.SSEvent("done", ev)
		}
		c.Writer.Flush()
		return
	}
	ch, unsubscribe := sess.Subscribe()
	defer unsubscribe()
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Writer.Flush()
	heartbeat := time.NewTicker(10 * time.Second)
	defer heartbeat.Stop()
	c.Stream(func(w io.Writer) bool {
		select {
		case <-c.Request.Context().Done():
			return false
		case <-heartbeat.C:
			_, err := io.WriteString(w, ": keep-alive\n\n")
			return err == nil
		case ev, ok := <-ch:
			if !ok {
				return false
			}
			if ev.Type == "done" || ev.Type == "error" {
				// 先提交历史再交付结束事件，客户端可以立即读取最新一页。
				select {
				case <-c.Request.Context().Done():
					return false
				case <-sess.saved:
					if sess.saveErr != nil {
						ev.SaveError = "历史保存失败，请及时导出这次追踪。"
					}
				}
			}
			c.SSEvent(ev.Type, ev)
			return true
		}
	})
}

// 保留旧记录的时间、协议、轮数和原始坐标，只更新内存里的派生值。
func refreshSummary(tr *store.Trace) {
	// 新格式的历史列表已省略跳表；详情和 SSE 回放则用当前版本重新判定。
	if len(tr.Hops) == 0 || tr.Error != "" {
		return
	}
	fresh := trace.Summarize(tr.Target, tr.ResolvedIP, tr.Probe, tr.Hops)
	if tr.Summary == nil {
		tr.Summary = &fresh
		return
	}
	tr.Summary.Locations = fresh.Locations
	tr.Summary.Countries = fresh.Countries
	tr.Summary.CountriesEN = fresh.CountriesEN
	tr.Summary.BiggestJump = fresh.BiggestJump
}

func (s *Server) list(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "40"))
	offset, _ := strconv.Atoi(c.Query("offset"))
	if limit < 1 || limit > 100 {
		limit = 40
	}
	items, total, err := s.Store.History(c.Query("q"), limit, max(offset, 0))
	if err != nil {
		respondError(c, http.StatusInternalServerError, err.Error())
		return
	}
	brief := make([]gin.H, 0, len(items))
	for _, it := range items {
		refreshSummary(&it.Trace)
		if it.Summary != nil {
			it.Summary.Locations = nil
		}
		brief = append(brief, gin.H{
			"id":         it.ID,
			"target":     it.Target,
			"resolvedIp": it.ResolvedIP,
			"probe":      it.Probe,
			"createdAt":  it.CreatedAt,
			"error":      it.Error,
			"errorEn":    locale.English(it.Error),
			"summary":    it.Summary,
			"hops":       it.Count,
		})
	}
	c.JSON(http.StatusOK, gin.H{"traces": brief, "total": total, "sources": s.Engine.Sources()})
}

func (s *Server) remove(c *gin.Context) {
	id := c.Param("id")
	s.mu.Lock()
	active := s.sessions[id]
	if active != nil {
		active.cancel()
	}
	delete(s.sessions, id)
	s.mu.Unlock()
	if active == nil {
		if err := s.Store.Delete(id); err != nil {
			respondError(c, http.StatusNotFound, err.Error())
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) clear(c *gin.Context) {
	s.mu.Lock()
	for _, sess := range s.sessions {
		sess.cancel()
	}
	clear(s.sessions)
	n, err := s.Store.Clear()
	s.mu.Unlock()
	if err != nil {
		respondError(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "deleted": n})
}

func (s *Server) get(c *gin.Context) {
	id := c.Param("id")
	s.mu.Lock()
	sess := s.sessions[id]
	s.mu.Unlock()
	var tr store.Trace
	done := true
	if sess != nil {
		tr, done = sess.snapshot()
	} else {
		var err error
		tr, err = s.Store.Get(id)
		if err != nil {
			respondError(c, http.StatusNotFound, err.Error())
			return
		}
		refreshSummary(&tr)
	}
	c.JSON(http.StatusOK, struct {
		store.Trace
		Done    bool   `json:"done"`
		ErrorEN string `json:"errorEn,omitempty"`
	}{tr, done, locale.English(tr.Error)})
}
