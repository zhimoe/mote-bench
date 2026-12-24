package mote

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// BinaryInfo describes the resolved Mote runtime executable.
type BinaryInfo struct {
	Available      bool   `json:"available"`
	Version        string `json:"version,omitempty"`
	Source         string `json:"source,omitempty"` // custom | env | bundled | path
	Path           string `json:"path,omitempty"`
	BundledVersion string `json:"bundledVersion,omitempty"`
	Archive        bool   `json:"archive"`
	Error          string `json:"error,omitempty"`
}

// Server is one running `mote serve` process bound to a workspace.
type Server struct {
	Dir     string
	Bin     string
	BinPath string
	Source  string
	Version string

	client  *Client
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stderr  *tailBuffer
	exited  chan struct{}
	mu      sync.Mutex
	exitErr error
	stopped bool
}

func (s *Server) Client() *Client { return s.client }

// Alive reports whether the serve process has not exited.
func (s *Server) Alive() bool {
	select {
	case <-s.exited:
		return false
	default:
		return true
	}
}

// Stop gracefully shuts the server down by closing its stdin (mote exits on
// stdin EOF) and falls back to killing the process after a short grace period.
func (s *Server) Stop() {
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return
	}
	s.stopped = true
	s.mu.Unlock()
	if s.stdin != nil {
		_ = s.stdin.Close()
	}
	select {
	case <-s.exited:
		return
	case <-time.After(3 * time.Second):
	}
	if s.cmd != nil && s.cmd.Process != nil {
		_ = s.cmd.Process.Kill()
	}
	select {
	case <-s.exited:
	case <-time.After(2 * time.Second):
	}
}

// StderrTail returns recent stderr output for diagnostics.
func (s *Server) StderrTail() string {
	if s.stderr == nil {
		return ""
	}
	return s.stderr.String()
}

type tailBuffer struct {
	mu  sync.Mutex
	buf []byte
	max int
}

func newTailBuffer(max int) *tailBuffer { return &tailBuffer{max: max} }

func (b *tailBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.buf = append(b.buf, p...)
	if len(b.buf) > b.max {
		b.buf = b.buf[len(b.buf)-b.max:]
	}
	return len(p), nil
}

func (b *tailBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return strings.TrimSpace(string(b.buf))
}

// Manager locates the Mote binary and owns one serve process per workspace.
type Manager struct {
	mu             sync.Mutex
	dataDir        string
	resourcesDir   string
	customPath     string
	extraEnv       func() []string
	servers        map[string]*Server
	starting       map[string]*sync.Mutex
	installing     sync.Mutex
	info           *BinaryInfo
	browserRuntime os.FileInfo
}

func NewManager(dataDir, resourcesDir string) *Manager {
	return &Manager{
		dataDir:      dataDir,
		resourcesDir: resourcesDir,
		servers:      make(map[string]*Server),
		starting:     make(map[string]*sync.Mutex),
	}
}

func (m *Manager) startLock(abs string) *sync.Mutex {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.starting == nil {
		m.starting = make(map[string]*sync.Mutex)
	}
	lk := m.starting[abs]
	if lk == nil {
		lk = &sync.Mutex{}
		m.starting[abs] = lk
	}
	return lk
}

func (m *Manager) SetBinary(path string) {
	m.mu.Lock()
	m.customPath = strings.TrimSpace(path)
	m.info = nil
	m.mu.Unlock()
}

func (m *Manager) SetExtraEnv(env func() []string) {
	m.mu.Lock()
	m.extraEnv = env
	m.mu.Unlock()
}

func (m *Manager) CustomBinary() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.customPath
}

// Refresh clears cached binary discovery state.
func (m *Manager) Refresh() {
	m.mu.Lock()
	m.info = nil
	m.mu.Unlock()
}

func archivePath(resourcesDir string) string {
	platformArchive := filepath.Join(resourcesDir, runtime.GOOS+"-"+runtime.GOARCH, "mote-runtime.tar.gz")
	if fileExists(platformArchive) {
		return platformArchive
	}
	// Packaged apps flatten platform resource folders into the Resources root.
	rootArchive := filepath.Join(resourcesDir, "mote-runtime.tar.gz")
	if fileExists(rootArchive) {
		return rootArchive
	}
	return platformArchive
}

func runtimeRoot(dataDir string) string {
	return filepath.Join(dataDir, "runtimes", "mote")
}

// Locate resolves the Mote runtime executable, extracting the bundled archive
// on first use when present.
func (m *Manager) Locate(ctx context.Context) BinaryInfo {
	m.mu.Lock()
	if m.info != nil {
		info := *m.info
		custom := m.customPath
		m.mu.Unlock()
		if custom != "" && fileExists(custom) {
			return info
		}
		if info.Available && fileExists(info.Path) {
			return info
		}
	} else {
		m.mu.Unlock()
	}
	info := m.resolve(ctx)
	m.mu.Lock()
	// Only cache when the custom path has not changed underneath us.
	if m.customPath == m.currentCustom(info) || info.Source != "custom" {
		copied := info
		m.info = &copied
	}
	m.mu.Unlock()
	return info
}

func (m *Manager) currentCustom(info BinaryInfo) string {
	if info.Source == "custom" {
		return info.Path
	}
	return ""
}

func (m *Manager) resolve(ctx context.Context) BinaryInfo {
	m.mu.Lock()
	custom := m.customPath
	resourcesDir := m.resourcesDir
	dataDir := m.dataDir
	m.mu.Unlock()

	info := BinaryInfo{Archive: fileExists(archivePath(resourcesDir))}
	info.BundledVersion = bundledVersion(resourcesDir)

	finish := func(path, source string) BinaryInfo {
		info.Available = true
		info.Path = path
		info.Source = source
		info.Version = binaryVersion(ctx, path)
		if info.Version == "" && source == "bundled" {
			info.Version = info.BundledVersion
		}
		return info
	}

	if custom != "" {
		if !fileExists(custom) {
			info.Error = "selected Mote binary does not exist"
			return info
		}
		return finish(custom, "custom")
	}
	if envPath := strings.TrimSpace(os.Getenv("MOTE_BENCH_MOTE")); envPath != "" {
		if fileExists(envPath) {
			return finish(envPath, "env")
		}
		info.Error = "MOTE_BENCH_MOTE points to a missing file"
	}
	if info.Archive {
		installCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
		err := m.Install(installCtx, false)
		cancel()
		if err != nil {
			info.Error = "extract bundled Mote runtime: " + err.Error()
		} else {
			path := filepath.Join(runtimeRoot(dataDir), info.BundledVersion, "bin", "mote")
			if runtime.GOOS == "windows" {
				path += ".exe"
			}
			if fileExists(path) {
				return finish(path, "bundled")
			}
		}
	}
	if path, err := exec.LookPath("mote"); err == nil {
		return finish(path, "path")
	}
	if info.Error == "" {
		info.Error = "Mote binary not found. Install Mote or choose a binary in Settings."
	}
	return info
}

func archiveFingerprint(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func binaryVersion(ctx context.Context, path string) string {
	vctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(vctx, path, "--version")
	hideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	fields := strings.Fields(strings.TrimSpace(string(out)))
	if len(fields) == 0 {
		return ""
	}
	return strings.TrimPrefix(fields[len(fields)-1], "v")
}

func bundledVersion(resourcesDir string) string {
	f, err := os.Open(archivePath(resourcesDir))
	if err != nil {
		return ""
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return ""
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err != nil {
			return ""
		}
		name := strings.TrimPrefix(filepath.ToSlash(hdr.Name), "./")
		if name == "VERSION" || name == "bin/VERSION" {
			raw, err := io.ReadAll(io.LimitReader(tr, 256))
			if err != nil {
				return ""
			}
			// The version becomes the directory replaced on upgrade.
			version := strings.TrimSpace(string(raw))
			if len(raw) == 256 || !filepath.IsLocal(version) || version == "." ||
				strings.ContainsAny(version, "/\\:\x00") || strings.HasSuffix(version, ".") {
				return ""
			}
			return version
		}
	}
}

// Install extracts the bundled runtime archive into the app data directory.
func (m *Manager) Install(ctx context.Context, force bool) error {
	m.installing.Lock()
	defer m.installing.Unlock()
	m.mu.Lock()
	resourcesDir := m.resourcesDir
	dataDir := m.dataDir
	m.mu.Unlock()
	archive := archivePath(resourcesDir)
	if !fileExists(archive) {
		return errors.New("no bundled Mote runtime is available for this platform")
	}
	version := bundledVersion(resourcesDir)
	if version == "" {
		return errors.New("bundled Mote archive has a missing or invalid VERSION")
	}
	target := filepath.Join(runtimeRoot(dataDir), version)
	binName := "bin/mote"
	if runtime.GOOS == "windows" {
		binName += ".exe"
	}
	stamp := archiveFingerprint(archive)
	if !force && fileExists(filepath.Join(target, filepath.FromSlash(binName))) {
		if data, err := os.ReadFile(filepath.Join(target, ".archive-sha256")); err == nil && strings.TrimSpace(string(data)) == stamp {
			m.Refresh()
			return nil
		}
	}
	if err := os.MkdirAll(runtimeRoot(dataDir), 0o700); err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(runtimeRoot(dataDir), ".extract-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	seen := map[string]bool{}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		name := strings.TrimPrefix(filepath.ToSlash(hdr.Name), "./")
		if name == "" || name == "." || strings.HasPrefix(name, "/") || strings.Contains(name, "..") {
			continue
		}
		clean := filepath.Clean(filepath.FromSlash(name))
		if !filepath.IsLocal(clean) {
			continue
		}
		dest := filepath.Join(tmp, clean)
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(dest, 0o700); err != nil {
				return err
			}
		case tar.TypeReg:
			if hdr.Size > 512<<20 || (name == binName && hdr.Size == 0) {
				return fmt.Errorf("invalid bundled runtime file size for %s", name)
			}
			if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
				return err
			}
			mode := os.FileMode(hdr.Mode).Perm() | 0o600
			if strings.HasPrefix(name, "bin/") {
				mode |= 0o700
			}
			out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
			if err != nil {
				return err
			}
			// #nosec G110 -- archive is a bundled application resource.
			if _, err := io.Copy(out, io.LimitReader(tr, 512<<20)); err != nil {
				out.Close()
				return err
			}
			if err := out.Close(); err != nil {
				return err
			}
			seen[name] = true
		}
	}
	if !seen[binName] {
		return errors.New("bundled Mote archive is missing bin/mote")
	}
	if stamp != "" {
		if err := os.WriteFile(filepath.Join(tmp, ".archive-sha256"), []byte(stamp+"\n"), 0o600); err != nil {
			return err
		}
	}
	if err := os.RemoveAll(target); err != nil {
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		return err
	}
	m.Refresh()
	return nil
}

// Server returns a running server for dir, starting `mote serve` if needed.
func (m *Manager) Server(ctx context.Context, dir string, trusted bool) (*Server, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	m.mu.Lock()
	if existing := m.servers[abs]; existing != nil && existing.Alive() {
		m.mu.Unlock()
		return existing, nil
	}
	m.mu.Unlock()

	info := m.Locate(ctx)
	if !info.Available {
		if info.Error != "" {
			return nil, errors.New(info.Error)
		}
		return nil, errors.New("Mote runtime is unavailable")
	}
	// Serialize starts per workspace so two callers never race two processes
	// against the same serve lock without stalling unrelated workspaces.
	wsLock := m.startLock(abs)
	wsLock.Lock()
	defer wsLock.Unlock()
	m.mu.Lock()
	if existing := m.servers[abs]; existing != nil && existing.Alive() {
		m.mu.Unlock()
		return existing, nil
	}
	extra := m.extraEnv
	m.mu.Unlock()

	srv, err := startServer(ctx, abs, info, extra, trusted)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	m.servers[abs] = srv
	m.mu.Unlock()
	go func() {
		<-srv.exited
		m.mu.Lock()
		if m.servers[abs] == srv {
			delete(m.servers, abs)
		}
		m.mu.Unlock()
	}()
	return srv, nil
}

// Running returns the live server for dir without starting one. It is the
// read-only counterpart of Server for status polling and busy checks.
func (m *Manager) Running(dir string) *Server {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	m.mu.Lock()
	srv := m.servers[abs]
	m.mu.Unlock()
	if srv != nil && srv.Alive() {
		return srv
	}
	return nil
}

// CloseDir stops the serve process for one workspace.
func (m *Manager) CloseDir(dir string) {
	abs, _ := filepath.Abs(dir)
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	m.mu.Lock()
	srv := m.servers[abs]
	delete(m.servers, abs)
	m.mu.Unlock()
	if srv != nil {
		srv.Stop()
	}
}

// CloseAll stops every workspace server.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	list := make([]*Server, 0, len(m.servers))
	for dir, srv := range m.servers {
		list = append(list, srv)
		delete(m.servers, dir)
	}
	m.mu.Unlock()
	var wg sync.WaitGroup
	for _, srv := range list {
		wg.Add(1)
		go func(s *Server) {
			defer wg.Done()
			s.Stop()
		}(srv)
	}
	wg.Wait()
}

// ActiveWorkspaces lists workspaces with a live server.
func (m *Manager) ActiveWorkspaces() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]string, 0, len(m.servers))
	for dir, srv := range m.servers {
		if srv.Alive() {
			out = append(out, dir)
		}
	}
	return out
}

func startServer(ctx context.Context, dir string, info BinaryInfo, extraEnv func() []string, trusted bool) (*Server, error) {
	token, err := NewToken()
	if err != nil {
		return nil, err
	}
	args := []string{
		"serve",
		"--host", "127.0.0.1",
		"--port", "0",
		"--workspace", dir,
		"--files",
		"--no-web",
		"--print-ready",
		"--exit-on-stdin-close",
	}
	if trusted {
		args = append(args, "--trust")
	}
	cmd := exec.Command(info.Path, args...)
	hideConsole(cmd)
	cmd.Dir = dir
	extras := []string{"MOTE_SERVE_TOKEN=" + token}
	if extraEnv != nil {
		for _, kv := range extraEnv() {
			if !trusted && (strings.HasPrefix(kv, "DESK_SCHEDULER_URL=") || strings.HasPrefix(kv, "DESK_SCHEDULER_TOKEN=")) {
				continue
			}
			extras = append(extras, kv)
		}
	}
	cmd.Env = mergeEnv(os.Environ(), extras)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	stderr := newTailBuffer(32 << 10)
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("start mote: %w", err)
	}
	exited := make(chan struct{})
	srv := &Server{
		Dir: dir, Bin: info.Path, BinPath: info.Path, Source: info.Source, Version: info.Version,
		cmd: cmd, stdin: stdin, stderr: stderr, exited: exited,
	}
	go func() {
		err := cmd.Wait()
		srv.mu.Lock()
		srv.exitErr = err
		srv.mu.Unlock()
		close(exited)
	}()

	type readyMsg struct {
		Type    string `json:"type"`
		URL     string `json:"url"`
		Version string `json:"version"`
		Pid     int    `json:"pid"`
	}
	readyCh := make(chan readyMsg, 1)
	go func() {
		reader := bufio.NewReaderSize(stdout, 64<<10)
		for {
			line, readErr := reader.ReadBytes('\n')
			trimmed := bytes.TrimSpace(line)
			if len(trimmed) > 0 && trimmed[0] == '{' {
				var msg readyMsg
				if json.Unmarshal(trimmed, &msg) == nil && msg.Type == "ready" && msg.URL != "" {
					readyCh <- msg
					// Keep draining stdout so the child never blocks on a full pipe.
					_, _ = io.Copy(io.Discard, reader)
					return
				}
			}
			if readErr != nil {
				return
			}
		}
	}()

	select {
	case msg := <-readyCh:
		if msg.Version != "" {
			srv.Version = msg.Version
		}
		srv.client = NewClient(msg.URL, token)
		return srv, nil
	case <-exited:
		_ = stdin.Close()
		tail := stderr.String()
		if tail == "" {
			tail = "process exited before becoming ready"
		}
		return nil, fmt.Errorf("mote serve failed: %s", tail)
	case <-ctx.Done():
		srv.Stop()
		return nil, ctx.Err()
	case <-time.After(25 * time.Second):
		srv.Stop()
		tail := stderr.String()
		if tail != "" {
			return nil, fmt.Errorf("mote serve timed out: %s", tail)
		}
		return nil, errors.New("mote serve timed out while starting")
	}
}

// mergeEnv appends extra KEY=VALUE pairs, replacing existing keys in place so
// overrides such as PATH take effect deterministically (case-insensitively on Windows).
func mergeEnv(base, extra []string) []string {
	norm := func(k string) string {
		if runtime.GOOS == "windows" {
			return strings.ToUpper(k)
		}
		return k
	}
	out := make([]string, 0, len(base)+len(extra))
	index := make(map[string]int, len(base))
	for _, entry := range base {
		key, _, _ := strings.Cut(entry, "=")
		index[norm(key)] = len(out)
		out = append(out, entry)
	}
	for _, entry := range extra {
		key, _, ok := strings.Cut(entry, "=")
		if !ok || key == "" {
			continue
		}
		nk := norm(key)
		if i, exists := index[nk]; exists {
			out[i] = entry
		} else {
			index[nk] = len(out)
			out = append(out, entry)
		}
	}
	return out
}

type BrowserResult struct {
	ProfileDir  string `json:"profileDir"`
	ResolvedBin string `json:"resolvedBin"`
	Pages       []struct {
		ID    string `json:"targetId"`
		Title string `json:"title"`
	} `json:"pages,omitempty"`
	JPEG string `json:"jpeg,omitempty"`
}

// BrowserControl uses the same runtime and bundled tools as workspace servers.
func (m *Manager) BrowserControl(ctx context.Context, action, arg string) (BrowserResult, error) {
	info := m.Locate(ctx)
	if !info.Available {
		return BrowserResult{}, fmt.Errorf("Mote runtime unavailable: %s", info.Error)
	}
	current, err := os.Stat(info.Path)
	if err != nil {
		return BrowserResult{}, err
	}
	m.mu.Lock()
	extra := m.extraEnv
	previous := m.browserRuntime
	m.mu.Unlock()
	// Older runtimes treat unknown commands as chat prompts. Probe once per
	// executable before passing a login URL or a local profile path.
	if previous == nil || !os.SameFile(previous, current) || previous.ModTime() != current.ModTime() || previous.Size() != current.Size() {
		check, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		help := exec.CommandContext(check, info.Path, "--help")
		hideConsole(help)
		usage, err := help.Output()
		if err != nil || !bytes.Contains(usage, []byte("browser status")) {
			return BrowserResult{}, errors.New("当前 Mote 运行时不支持浏览器管理，请更新运行时")
		}
		m.mu.Lock()
		m.browserRuntime = current
		m.mu.Unlock()
	}
	args := []string{"browser", action}
	if arg != "" {
		if strings.HasPrefix(arg, "-") {
			return BrowserResult{}, errors.New("invalid browser control argument")
		}
		args = append(args, arg)
	}
	c, cancel := context.WithTimeout(ctx, 35*time.Second)
	defer cancel()
	cmd := exec.CommandContext(c, info.Path, args...)
	hideConsole(cmd)
	if extra != nil {
		cmd.Env = mergeEnv(os.Environ(), extra())
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	data, err := cmd.Output()
	if err != nil {
		return BrowserResult{}, fmt.Errorf("Mote 浏览器管理失败：%w %s", err, strings.TrimSpace(stderr.String()))
	}
	var result BrowserResult
	if json.Unmarshal(data, &result) != nil || result.ProfileDir == "" {
		return BrowserResult{}, errors.New("请更新 Mote 运行时以支持浏览器管理")
	}
	return result, nil
}
