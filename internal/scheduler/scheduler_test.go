package scheduler

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

func TestParseCronAndNext(t *testing.T) {
	base := time.Date(2026, 12, 14, 10, 15, 30, 0, time.Local) // Monday

	cases := []struct {
		expr string
		want time.Time
	}{
		{"*/15 * * * *", time.Date(2026, 12, 14, 10, 30, 0, 0, time.Local)},
		{"0 9 * * *", time.Date(2026, 12, 15, 9, 0, 0, 0, time.Local)},
		{"@hourly", time.Date(2026, 12, 14, 11, 0, 0, 0, time.Local)},
		{"@daily", time.Date(2026, 12, 15, 0, 0, 0, 0, time.Local)},
		{"30 10 * * 1", time.Date(2026, 12, 14, 10, 30, 0, 0, time.Local)},
		{"0 8 * * 7", time.Date(2026, 12, 20, 8, 0, 0, 0, time.Local)}, // Sunday=7
	}
	for _, tc := range cases {
		s, err := ParseCron(tc.expr)
		if err != nil {
			t.Fatalf("ParseCron(%q) unexpected error: %v", tc.expr, err)
		}
		got, err := s.Next(base)
		if err != nil {
			t.Fatalf("Next(%q) error: %v", tc.expr, err)
		}
		if !got.Equal(tc.want) {
			t.Errorf("Next(%q) = %v, want %v", tc.expr, got, tc.want)
		}
	}

	for _, bad := range []string{"", "* * *", "60 * * * *", "*/0 * * * *", "0 25 * * *", "0 0 32 * *", "0 0 * 13 *"} {
		if _, err := ParseCron(bad); err == nil {
			t.Errorf("ParseCron(%q) succeeded, want error", bad)
		}
	}
}

func TestStorePersistenceAndTick(t *testing.T) {
	dir := t.TempDir()
	var runs atomic.Int32
	done := make(chan string, 4)

	now := time.Date(2026, 12, 14, 9, 0, 5, 0, time.Local)
	store, err := Open(dir, func(_ context.Context, task Task) (string, error) {
		runs.Add(1)
		done <- task.ID
		return "sess-1", nil
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	store.now = func() time.Time { return now }

	saved, err := store.Save(Task{
		Name:      "Morning report",
		Directory: "/tmp/ws",
		Prompt:    "Summarize changes",
		Cron:      "0 9 * * *",
		Enabled:   true,
	})
	if err != nil || saved.ID == "" {
		t.Fatalf("Save() = %+v, %v", saved, err)
	}

	// Reopen from disk to confirm persistence.
	reopened, err := Open(dir, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if list := reopened.List(); len(list) != 1 || list[0].Name != "Morning report" {
		t.Fatalf("reopened List() = %+v", list)
	}

	// Tick at 09:00:05 triggers once; ticking again in the same minute does not duplicate.
	store.tick(t.Context())
	select {
	case id := <-done:
		if id != saved.ID {
			t.Fatalf("ran %q, want %q", id, saved.ID)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for scheduled task to run")
	}
	store.tick(t.Context())
	if runs.Load() != 1 {
		t.Fatalf("runs = %d, want 1", runs.Load())
	}

	// Wait briefly for execute() to persist status.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		list := store.List()
		if len(list) == 1 && list[0].LastStatus == "ok" && list[0].LastSessionID == "sess-1" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	list := store.List()
	if list[0].LastStatus != "ok" || list[0].LastSessionID != "sess-1" {
		t.Fatalf("after run task = %+v", list[0])
	}

	if err := store.Delete(saved.ID); err != nil {
		t.Fatal(err)
	}
	if len(store.List()) != 0 {
		t.Fatalf("List() after delete = %+v", store.List())
	}
}

func TestStoreRunNowErrorRecorded(t *testing.T) {
	store, err := Open(t.TempDir(), func(context.Context, Task) (string, error) {
		return "", errors.New("boom")
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := store.Save(Task{
		Name: "Fail", Directory: "/ws", Prompt: "hi", Cron: "0 9 * * *", Enabled: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.RunNow(t.Context(), saved.ID); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if got := store.List()[0]; got.LastStatus == "error" && got.LastError == "boom" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("expected error status, got %+v", store.List()[0])
}

func TestCronNextAcrossDSTSpringForward(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Skipf("tzdata unavailable: %v", err)
	}
	// 2024-03-10 02:00 does not exist in New York; Next must still terminate.
	after := time.Date(2024, 3, 10, 1, 30, 0, 0, loc)
	daily, err := ParseCron("0 0 * * *")
	if err != nil {
		t.Fatal(err)
	}
	next, err := daily.Next(after)
	if err != nil {
		t.Fatal(err)
	}
	want := time.Date(2024, 3, 11, 0, 0, 0, 0, loc)
	if !next.Equal(want) {
		t.Fatalf("daily Next() = %v, want %v", next, want)
	}
	three, err := ParseCron("0 3 * * *")
	if err != nil {
		t.Fatal(err)
	}
	next, err = three.Next(after)
	if err != nil {
		t.Fatal(err)
	}
	want = time.Date(2024, 3, 10, 3, 0, 0, 0, loc)
	if !next.Equal(want) {
		t.Fatalf("daily 3am Next() = %v, want %v", next, want)
	}
	if next.Before(after) {
		t.Fatalf("Next() returned a time before after: %v < %v", next, after)
	}
}
