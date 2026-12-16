//go:build windows

package main

import (
	"os/exec"
	"strconv"
	"time"
)

func startDedicatedProcess(cmd *exec.Cmd) error {
	return cmd.Start()
}

func terminateDedicatedProcess(cmd *exec.Cmd, done <-chan struct{}, timeout time.Duration) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	pid := strconv.Itoa(cmd.Process.Pid)
	_ = exec.Command("taskkill", "/PID", pid).Run()
	select {
	case <-done:
		return
	case <-time.After(timeout):
	}
	_ = exec.Command("taskkill", "/T", "/F", "/PID", pid).Run()
}
