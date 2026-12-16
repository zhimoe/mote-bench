//go:build !windows

package process

import (
	"context"
	"os/exec"
	"testing"
	"time"
)

func TestCommandRunsAndCapturesOutput(t *testing.T) {
	cmd := Command(context.Background(), "sh", "-c", "printf hello")
	cmd.Dir = t.TempDir()
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != "hello" {
		t.Fatalf("output = %q", out)
	}
	if cmd.SysProcAttr == nil || !cmd.SysProcAttr.Setpgid {
		t.Fatalf("SysProcAttr = %+v, want Setpgid", cmd.SysProcAttr)
	}
	if cmd.Cancel == nil {
		t.Fatal("Cancel hook is missing")
	}
	// The cancel hook is safe before a process starts.
	unstarted := Command(context.Background(), "true")
	if err := unstarted.Cancel(); err != nil {
		t.Fatalf("Cancel before start = %v", err)
	}
}

func TestCommandCancelStopsChildProcesses(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("sh not available")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cmd := Command(ctx, "sh", "-c", "sleep 30 & wait")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	cancel()
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancelled command exited without error")
		}
	case <-time.After(3 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("cancelled command did not exit promptly")
	}
}

func TestAttachNilAndSetCmdLineNoop(t *testing.T) {
	cleanup, err := Attach(nil)
	if err != nil {
		t.Fatal(err)
	}
	cleanup()
	cleanupUnstarted, err := Attach(&exec.Cmd{})
	if err != nil {
		t.Fatal(err)
	}
	cleanupUnstarted()

	cmd := Command(context.Background(), "true")
	SetCmdLine(cmd, "ignored /c line")
	if cmd.SysProcAttr == nil {
		t.Fatalf("unexpected SysProcAttr: %+v", cmd.SysProcAttr)
	}
}
