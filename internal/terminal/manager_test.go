package terminal

import (
	"encoding/base64"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestManagerOpenWriteResizeAndClose(t *testing.T) {
	var mu sync.Mutex
	var output strings.Builder
	gotData := make(chan struct{}, 16)
	exited := make(chan ExitEvent, 4)

	mgr := NewManager(
		func(ev DataEvent) {
			raw, err := base64.StdEncoding.DecodeString(ev.Data)
			if err != nil {
				return
			}
			mu.Lock()
			output.Write(raw)
			mu.Unlock()
			select {
			case gotData <- struct{}{}:
			default:
			}
		},
		func(ev ExitEvent) {
			select {
			case exited <- ev:
			default:
			}
		},
	)
	defer mgr.CloseAll()

	dir := t.TempDir()
	info, err := mgr.Open(dir, 80, 24)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if info.ID == "" || info.Title == "" || info.Dir != dir {
		t.Fatalf("unexpected SessionInfo: %+v", info)
	}

	if err := mgr.Resize(info.ID, 100, 30); err != nil {
		t.Fatalf("Resize failed: %v", err)
	}

	marker := "PI_DESK_PTY_OK_12345"
	if err := mgr.Write(info.ID, "echo "+marker+"\n"); err != nil {
		t.Fatalf("Write failed: %v", err)
	}

	deadline := time.After(5 * time.Second)
	for {
		mu.Lock()
		text := output.String()
		mu.Unlock()
		if strings.Contains(text, marker) {
			break
		}
		select {
		case <-gotData:
		case <-deadline:
			t.Fatalf("timed out waiting for PTY output containing %q; got %q", marker, text)
		}
	}

	if err := mgr.Close(info.ID); err != nil {
		t.Fatalf("Close failed: %v", err)
	}
	if err := mgr.Write(info.ID, "echo after-close\n"); err == nil {
		t.Fatal("expected Write after Close to fail")
	}
}
