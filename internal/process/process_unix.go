//go:build !windows

package process

import (
	"context"
	"os/exec"
	"syscall"
)

func Command(ctx context.Context, binary string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	return cmd
}

// Attach binds a started child process to the parent lifecycle. On Unix,
// Setpgid + Kill(-pid, SIGKILL) already tears down the full process group.
func Attach(cmd *exec.Cmd) (func(), error) {
	return func() {
		if cmd != nil && cmd.Process != nil {
			_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
	}, nil
}

// SetCmdLine is a no-op outside Windows.
func SetCmdLine(*exec.Cmd, string) {}
