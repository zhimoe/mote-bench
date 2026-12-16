package terminal

import (
	"cmp"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// SessionInfo describes an active terminal tab returned to the frontend.
type SessionInfo struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Dir   string `json:"dir"`
}

// DataEvent carries base64-encoded raw terminal bytes from PTY stdout.
type DataEvent struct {
	ID   string `json:"id"`
	Data string `json:"data"`
}

// ExitEvent notifies the frontend that a terminal shell has exited.
type ExitEvent struct {
	ID   string `json:"id"`
	Code int    `json:"code"`
}

type session struct {
	id   string
	proc *ptyProc
	done chan struct{}
}

// Manager owns interactive PTY sessions for the desktop app.
type Manager struct {
	onData func(DataEvent)
	onExit func(ExitEvent)

	nextID atomic.Int64

	mu       sync.Mutex
	closed   bool
	sessions map[string]*session
}

func NewManager(onData func(DataEvent), onExit func(ExitEvent)) *Manager {
	return &Manager{
		onData:   onData,
		onExit:   onExit,
		sessions: make(map[string]*session),
	}
}

func (m *Manager) Open(dir string, cols, rows int) (SessionInfo, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return SessionInfo{}, errors.New("terminal manager closed")
	}
	m.mu.Unlock()

	cols = max(20, min(cols, 500))
	rows = max(5, min(rows, 200))

	workDir := resolveWorkDir(dir)
	shellPath, shellArgs, shellTitle := defaultShell()
	env := terminalEnv()

	proc, err := startPTY(ptyOptions{
		Path: shellPath,
		Args: shellArgs,
		Dir:  workDir,
		Env:  env,
		Cols: cols,
		Rows: rows,
	})
	if err != nil {
		return SessionInfo{}, err
	}

	id := fmt.Sprintf("term-%d", m.nextID.Add(1))
	sess := &session{id: id, proc: proc, done: make(chan struct{})}

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		_ = proc.Close()
		proc.Kill()
		return SessionInfo{}, errors.New("terminal manager closed")
	}
	m.sessions[id] = sess
	m.mu.Unlock()

	go m.pump(sess)

	return SessionInfo{
		ID:    id,
		Title: shellTitle,
		Dir:   workDir,
	}, nil
}

func (m *Manager) Write(id, data string) error {
	sess := m.get(id)
	if sess == nil {
		return errors.New("terminal session not found")
	}
	_, err := sess.proc.Write([]byte(data))
	return err
}

func (m *Manager) Resize(id string, cols, rows int) error {
	sess := m.get(id)
	if sess == nil {
		return nil
	}
	return sess.proc.Resize(max(20, min(cols, 500)), max(5, min(rows, 200)))
}

func (m *Manager) Close(id string) error {
	m.mu.Lock()
	sess := m.sessions[id]
	delete(m.sessions, id)
	m.mu.Unlock()
	if sess == nil {
		return nil
	}
	m.terminate(sess)
	return nil
}

func (m *Manager) CloseAll() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	list := make([]*session, 0, len(m.sessions))
	for _, s := range m.sessions {
		list = append(list, s)
	}
	clear(m.sessions)
	m.mu.Unlock()

	var wg sync.WaitGroup
	for _, s := range list {
		wg.Go(func() { m.terminate(s) })
	}
	wg.Wait()
}

func (m *Manager) get(id string) *session {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sessions[id]
}

func (m *Manager) terminate(sess *session) {
	_ = sess.proc.Close()
	select {
	case <-sess.proc.exited:
	case <-time.After(800 * time.Millisecond):
		sess.proc.Kill()
		select {
		case <-sess.proc.exited:
		case <-time.After(800 * time.Millisecond):
		}
	}
}

// pump reads raw PTY bytes and batches them up to 16ms / 32KiB to keep WebView
// rendering responsive under heavy stdout (builds, test logs).
func (m *Manager) pump(sess *session) {
	defer close(sess.done)

	chunks := make(chan []byte, 32)
	go func() {
		defer close(chunks)
		buf := make([]byte, 8192)
		for {
			n, err := sess.proc.Read(buf)
			if n > 0 {
				cp := make([]byte, n)
				copy(cp, buf[:n])
				chunks <- cp
			}
			if err != nil {
				if !errors.Is(err, io.EOF) {
					// PTY closed or process exited.
				}
				return
			}
		}
	}()

	var pending []byte
	var timer *time.Timer
	var timerCh <-chan time.Time

	flush := func() {
		if len(pending) == 0 {
			return
		}
		if m.onData != nil {
			m.onData(DataEvent{
				ID:   sess.id,
				Data: base64.StdEncoding.EncodeToString(pending),
			})
		}
		pending = pending[:0]
		if timer != nil {
			timer.Stop()
			timer = nil
			timerCh = nil
		}
	}

	for {
		select {
		case chunk, ok := <-chunks:
			if !ok {
				flush()
				<-sess.proc.exited
				_ = sess.proc.Close()
				m.mu.Lock()
				_, tracked := m.sessions[sess.id]
				delete(m.sessions, sess.id)
				m.mu.Unlock()
				if tracked && m.onExit != nil {
					m.onExit(ExitEvent{ID: sess.id, Code: sess.proc.code})
				}
				return
			}
			pending = append(pending, chunk...)
			if len(pending) >= 32*1024 {
				flush()
			} else if timer == nil {
				timer = time.NewTimer(16 * time.Millisecond)
				timerCh = timer.C
			}
		case <-timerCh:
			flush()
		}
	}
}

func resolveWorkDir(dir string) string {
	dir = strings.TrimSpace(dir)
	if dir != "" {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return dir
		}
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return home
	}
	return "."
}

func defaultShell() (path string, args []string, title string) {
	if runtime.GOOS == "windows" {
		for _, candidate := range []struct {
			bin   string
			title string
		}{
			{"pwsh.exe", "pwsh"},
			{"powershell.exe", "PowerShell"},
		} {
			if resolved, err := exec.LookPath(candidate.bin); err == nil {
				return resolved, []string{resolved, "-NoLogo"}, candidate.title
			}
		}
		comspec := cmp.Or(strings.TrimSpace(os.Getenv("COMSPEC")), "cmd.exe")
		return comspec, []string{comspec}, "cmd"
	}

	shell := strings.TrimSpace(os.Getenv("SHELL"))
	if shell == "" {
		if runtime.GOOS == "darwin" {
			shell = "/bin/zsh"
		} else {
			shell = "/bin/bash"
		}
	}
	if _, err := os.Stat(shell); err != nil {
		shell = "/bin/sh"
	}
	base := filepath.Base(shell)
	// Start as a login shell so user PATH / nvm / homebrew profiles load properly.
	return shell, []string{"-" + base}, base
}

func terminalEnv() []string {
	base := os.Environ()
	out := make([]string, 0, len(base)+4)
	hasLang := false
	for _, entry := range base {
		switch {
		case strings.HasPrefix(entry, "TERM="),
			strings.HasPrefix(entry, "COLORTERM="),
			strings.HasPrefix(entry, "TERM_PROGRAM="):
			continue
		case strings.HasPrefix(entry, "LANG="), strings.HasPrefix(entry, "LC_ALL="):
			hasLang = true
		}
		out = append(out, entry)
	}
	out = append(out,
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"TERM_PROGRAM=Pi-Desk",
	)
	if !hasLang && runtime.GOOS != "windows" {
		out = append(out, "LANG=en_US.UTF-8")
	}
	if agentBin := piAgentBin(); agentBin != "" {
		pathValue := agentBin + string(os.PathListSeparator) + os.Getenv("PATH")
		replaced := false
		for i, entry := range out {
			if strings.HasPrefix(entry, "PATH=") || runtime.GOOS == "windows" && strings.HasPrefix(strings.ToUpper(entry), "PATH=") {
				out[i] = "PATH=" + pathValue
				replaced = true
				break
			}
		}
		if !replaced {
			out = append(out, "PATH="+pathValue)
		}
	}
	return out
}

func piAgentBin() string {
	if dir := strings.TrimSpace(os.Getenv("PI_CODING_AGENT_DIR")); dir != "" {
		return filepath.Join(dir, "bin")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".pi", "agent", "bin")
}
