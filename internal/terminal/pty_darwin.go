package terminal

import (
	"bytes"
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

// The ioctls of grantpt, unlockpt and ptsname on macOS (sys/ttycom.h).
const (
	tiocptygrant = 0x20007454
	tiocptyunlk  = 0x20007452
	tiocptygname = 0x40807453
)

func openMaster() (*os.File, string, error) {
	master, err := openBlocking("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY)
	if err != nil {
		return nil, "", fmt.Errorf("pty: %w", err)
	}
	var name [128]byte
	for _, step := range []struct {
		req uintptr
		arg unsafe.Pointer
	}{{tiocptygrant, nil}, {tiocptyunlk, nil}, {tiocptygname, unsafe.Pointer(&name[0])}} {
		if err := ioctl(master, step.req, step.arg); err != nil {
			master.Close()
			return nil, "", fmt.Errorf("pty: %w", err)
		}
	}
	n := bytes.IndexByte(name[:], 0)
	if n < 0 {
		n = len(name)
	}
	return master, string(name[:n]), nil
}

// openBlocking opens a path without letting os.OpenFile move the descriptor
// into non-blocking mode (avoids macOS fcntl(F_SETFL) ENOTTY on pty masters).
func openBlocking(path string, flag int) (*os.File, error) {
	fd, err := syscall.Open(path, flag|syscall.O_CLOEXEC, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	return os.NewFile(uintptr(fd), path), nil
}

func openSlave(name string) (*os.File, error) {
	return openBlocking(name, os.O_RDWR|syscall.O_NOCTTY)
}

func (p *ptyProc) hangup() {
	if pg := p.Foreground(); pg > 0 {
		_ = syscall.Kill(-pg, syscall.SIGHUP)
	}
	if p.cmd.Process != nil {
		_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGHUP)
	}
}
