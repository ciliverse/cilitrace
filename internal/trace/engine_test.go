package trace

import (
	"testing"
	"time"

	"github.com/ciliverse/cilitrace/internal/model"
)

func TestSlowSubscriberCanReplayCompletedSession(t *testing.T) {
	session := &Session{finished: make(chan struct{})}
	slow, unsubscribe := session.Subscribe()

	go func() {
		for i := 0; i < 200; i++ {
			session.upsertHop(model.Hop{TTL: 1, Sent: 1})
		}
		session.finish(model.NewEvent("done", ""), nil)
	}()

	select {
	case <-session.Done():
	case <-time.After(time.Second):
		t.Fatal("slow subscriber blocked trace completion")
	}
	unsubscribe()
	for range slow {
	}

	replay, stopReplay := session.Subscribe()
	defer stopReplay()
	hop := <-replay
	if hop.Hop == nil || hop.Hop.Sent != 200 {
		t.Fatalf("replayed hop = %+v, want 200 probes", hop.Hop)
	}
	if event := <-replay; event.Type != "done" {
		t.Fatalf("replayed terminal event = %q, want done", event.Type)
	}
	if _, open := <-replay; open {
		t.Fatal("completed stream should be closed")
	}
}
