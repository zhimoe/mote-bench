package terminal

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

// ptyProc is a program running in a Windows ConPTY pseudo console inside a job object.
// Adapted from Kero (MIT License).
type ptyProc struct {
	mu         sync.Mutex
	console    uintptr
	cols, rows int
	in         *os.File
	out        *os.File
	process    windows.Handle
	job        windows.Handle
	exited     chan struct{}
	code       int
}

type ptyOptions struct {
	Path       string
	Args       []string
	Dir        string
	Env        []string
	Cols, Rows int
}

var (
	kernel32                              = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsole               = kernel32.NewProc("CreatePseudoConsole")
	procResizePseudoConsole               = kernel32.NewProc("ResizePseudoConsole")
	procClosePseudoConsole                = kernel32.NewProc("ClosePseudoConsole")
	procInitializeProcThreadAttributeList = kernel32.NewProc("InitializeProcThreadAttributeList")
	procUpdateProcThreadAttribute         = kernel32.NewProc("UpdateProcThreadAttribute")
	procDeleteProcThreadAttributeList     = kernel32.NewProc("DeleteProcThreadAttributeList")
	procSetConsoleCtrlHandler             = kernel32.NewProc("SetConsoleCtrlHandler")
)

const procThreadAttributePseudoConsole = 0x00020016

type startupInfoEx struct {
	windows.StartupInfo
	attributes uintptr
}

func startPTY(o ptyOptions) (*ptyProc, error) {
	if err := procCreatePseudoConsole.Find(); err != nil {
		return nil, errors.New("pty: ConPTY needs Windows 10 1809 or later")
	}
	var inR, inW, outR, outW windows.Handle
	if err := windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, fmt.Errorf("pty: %w", err)
	}
	if err := windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		windows.CloseHandle(inR)
		windows.CloseHandle(inW)
		return nil, fmt.Errorf("pty: %w", err)
	}
	var console uintptr
	r, _, _ := procCreatePseudoConsole.Call(coord(o.Cols, o.Rows), uintptr(inR), uintptr(outW), 0, uintptr(unsafe.Pointer(&console)))
	windows.CloseHandle(inR)
	windows.CloseHandle(outW)
	if r != 0 {
		windows.CloseHandle(inW)
		windows.CloseHandle(outR)
		return nil, fmt.Errorf("pty: CreatePseudoConsole: %w", syscall.Errno(r&0xFFFF))
	}
	p := &ptyProc{
		console: console,
		cols:    o.Cols,
		rows:    o.Rows,
		in:      os.NewFile(uintptr(inW), "conpty-in"),
		out:     os.NewFile(uintptr(outR), "conpty-out"),
		exited:  make(chan struct{}),
	}
	if err := p.spawn(o); err != nil {
		p.Close()
		p.out.Close()
		return nil, err
	}
	go p.wait()
	return p, nil
}

func (p *ptyProc) spawn(o ptyOptions) error {
	procSetConsoleCtrlHandler.Call(0, 0)
	var size uintptr
	procInitializeProcThreadAttributeList.Call(0, 1, 0, uintptr(unsafe.Pointer(&size)))
	list := make([]byte, size)
	if r, _, err := procInitializeProcThreadAttributeList.Call(uintptr(unsafe.Pointer(&list[0])), 1, 0, uintptr(unsafe.Pointer(&size))); r == 0 {
		return fmt.Errorf("pty: InitializeProcThreadAttributeList: %w", err)
	}
	defer procDeleteProcThreadAttributeList.Call(uintptr(unsafe.Pointer(&list[0])))
	if r, _, err := procUpdateProcThreadAttribute.Call(uintptr(unsafe.Pointer(&list[0])), 0, procThreadAttributePseudoConsole, p.console, unsafe.Sizeof(p.console), 0, 0); r == 0 {
		return fmt.Errorf("pty: UpdateProcThreadAttribute: %w", err)
	}
	si := startupInfoEx{attributes: uintptr(unsafe.Pointer(&list[0]))}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = windows.InvalidHandle, windows.InvalidHandle, windows.InvalidHandle

	cmdline, err := windows.UTF16PtrFromString(commandLine(o.Path, o.Args))
	if err != nil {
		return err
	}
	var dir *uint16
	if o.Dir != "" {
		if dir, err = windows.UTF16PtrFromString(o.Dir); err != nil {
			return err
		}
	}
	var env *uint16
	if o.Env != nil {
		block := environmentBlock(o.Env)
		env = &block[0]
	}
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_SUSPENDED)
	var pi windows.ProcessInformation
	if err := windows.CreateProcess(nil, cmdline, nil, nil, false, flags, env, dir, &si.StartupInfo, &pi); err != nil {
		return fmt.Errorf("pty: starting %s: %w", o.Path, err)
	}
	if job, err := windows.CreateJobObject(nil, nil); err == nil {
		info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{
			BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{
				LimitFlags: windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
			},
		}
		_, _ = windows.SetInformationJobObject(
			job,
			windows.JobObjectExtendedLimitInformation,
			uintptr(unsafe.Pointer(&info)),
			uint32(unsafe.Sizeof(info)),
		)
		if windows.AssignProcessToJobObject(job, pi.Process) == nil {
			p.job = job
		} else {
			windows.CloseHandle(job)
		}
	}
	windows.ResumeThread(pi.Thread)
	windows.CloseHandle(pi.Thread)
	p.process = pi.Process
	return nil
}

func (p *ptyProc) wait() {
	windows.WaitForSingleObject(p.process, windows.INFINITE)
	var code uint32
	windows.GetExitCodeProcess(p.process, &code)
	p.code = int(code)
	p.mu.Lock()
	if p.job != 0 {
		windows.CloseHandle(p.job)
		p.job = 0
	}
	windows.CloseHandle(p.process)
	p.process = 0
	p.mu.Unlock()
	close(p.exited)
	_ = p.Close()
}

func (p *ptyProc) Read(b []byte) (int, error) {
	n, err := p.out.Read(b)
	if err != nil && n == 0 && (errors.Is(err, os.ErrClosed) || errors.Is(err, windows.ERROR_BROKEN_PIPE)) {
		err = io.EOF
	}
	return n, err
}

func (p *ptyProc) Write(b []byte) (int, error) { return p.in.Write(b) }

func (p *ptyProc) Resize(cols, rows int) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.console == 0 {
		return os.ErrClosed
	}
	if cols != p.cols && rows != p.rows {
		if err := p.resize(cols, p.rows); err != nil {
			return err
		}
	}
	return p.resize(cols, rows)
}

func (p *ptyProc) resize(cols, rows int) error {
	if r, _, _ := procResizePseudoConsole.Call(p.console, coord(cols, rows)); r != 0 {
		return fmt.Errorf("pty: ResizePseudoConsole: %w", syscall.Errno(r&0xFFFF))
	}
	p.cols, p.rows = cols, rows
	return nil
}

func (p *ptyProc) Close() error {
	p.mu.Lock()
	console := p.console
	p.console = 0
	p.mu.Unlock()
	if console == 0 {
		return nil
	}
	_ = p.in.Close()
	go func() {
		procClosePseudoConsole.Call(console)
		_ = p.out.Close()
	}()
	return nil
}

func (p *ptyProc) Kill() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.job != 0 && windows.TerminateJobObject(p.job, 1) == nil {
		return
	}
	if p.process != 0 {
		_ = windows.TerminateProcess(p.process, 1)
	}
}

func coord(cols, rows int) uintptr {
	return uintptr(uint16(max(1, min(cols, 0x7FFF)))) | uintptr(uint16(max(1, min(rows, 0x7FFF))))<<16
}

func commandLine(path string, args []string) string {
	parts := []string{windows.EscapeArg(path)}
	if len(args) > 1 {
		for _, a := range args[1:] {
			parts = append(parts, windows.EscapeArg(a))
		}
	}
	return strings.Join(parts, " ")
}

func environmentBlock(env []string) []uint16 {
	var b []uint16
	for _, kv := range env {
		b = append(b, utf16.Encode([]rune(kv))...)
		b = append(b, 0)
	}
	if len(b) == 0 {
		b = append(b, 0)
	}
	return append(b, 0)
}
