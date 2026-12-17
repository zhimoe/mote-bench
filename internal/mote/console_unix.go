//go:build !windows

package mote

import "os/exec"

func hideConsole(cmd *exec.Cmd) {}
