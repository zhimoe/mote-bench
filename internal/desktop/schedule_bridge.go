package desktop

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/zhimoe/mote-bench/internal/agent"
	"github.com/zhimoe/mote-bench/internal/scheduler"
)

const (
	scheduleBridgeURLEnv   = "DESK_SCHEDULER_URL"
	scheduleBridgeTokenEnv = "DESK_SCHEDULER_TOKEN"
)

// scheduleBridge exposes the desktop scheduler to agent skills over a
// loopback-only HTTP API. The random bearer token is passed to child agent
// processes through the environment, so only this app's sessions can call it.
type scheduleBridge struct {
	url       string
	token     string
	file      string
	server    *http.Server
	closeOnce sync.Once
}

func startScheduleBridge(d *Desktop) (*scheduleBridge, error) {
	if d == nil || d.schedules == nil {
		return nil, errors.New("scheduler is unavailable")
	}
	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	b := &scheduleBridge{
		url:   "http://" + listener.Addr().String(),
		token: hex.EncodeToString(tokenBytes),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /workspaces", b.authorize(d.handleBridgeWorkspaces))
	mux.HandleFunc("GET /schedules", b.authorize(d.handleBridgeSchedules))
	mux.HandleFunc("POST /schedules", b.authorize(d.handleBridgeSaveSchedule))
	mux.HandleFunc("DELETE /schedules/{id}", b.authorize(d.handleBridgeDeleteSchedule))
	b.server = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	// Persist connection details for agent shells whose sandbox strips custom
	// environment variables (macOS Seatbelt / Linux bwrap).
	if d.dataDir != "" {
		b.file = filepath.Join(d.dataDir, "scheduler.json")
		if payload, err := json.Marshal(map[string]string{"url": b.url, "token": b.token}); err == nil {
			if err := os.WriteFile(b.file, payload, 0o600); err != nil {
				log.Printf("schedule bridge file: %v", err)
				b.file = ""
			}
		}
	}
	go func() {
		if err := b.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("schedule bridge: %v", err)
		}
	}()
	return b, nil
}

// Env returns the environment variables that let agent sessions discover the
// bridge URL and bearer token.
func (b *scheduleBridge) Env() []string {
	if b == nil {
		return nil
	}
	return []string{
		scheduleBridgeURLEnv + "=" + b.url,
		scheduleBridgeTokenEnv + "=" + b.token,
	}
}

func (b *scheduleBridge) Close() {
	if b == nil {
		return
	}
	b.closeOnce.Do(func() {
		_ = b.server.Close()
		if b.file != "" {
			_ = os.Remove(b.file)
		}
	})
}

func (b *scheduleBridge) authorize(next http.HandlerFunc) http.HandlerFunc {
	const prefix = "Bearer "
	return func(w http.ResponseWriter, r *http.Request) {
		presented := ""
		if header := r.Header.Get("Authorization"); strings.HasPrefix(header, prefix) {
			presented = strings.TrimPrefix(header, prefix)
		}
		if subtle.ConstantTimeCompare([]byte(presented), []byte(b.token)) != 1 {
			writeBridgeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func writeBridgeJSON(w http.ResponseWriter, status int, value any) {
	data, err := json.Marshal(value)
	if err != nil {
		http.Error(w, `{"error":"failed to encode response"}`, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func writeBridgeError(w http.ResponseWriter, status int, message string) {
	writeBridgeJSON(w, status, map[string]string{"error": message})
}

type bridgeWorkspace struct {
	Directory string `json:"directory"`
	Name      string `json:"name"`
}

func (d *Desktop) handleBridgeWorkspaces(w http.ResponseWriter, _ *http.Request) {
	folders := d.folders.List()
	out := make([]bridgeWorkspace, 0, len(folders))
	for _, folder := range folders {
		if !folder.Trusted {
			continue
		}
		out = append(out, bridgeWorkspace{Directory: folder.Directory, Name: folder.Name})
	}
	writeBridgeJSON(w, http.StatusOK, out)
}

func (d *Desktop) handleBridgeSchedules(w http.ResponseWriter, _ *http.Request) {
	writeBridgeJSON(w, http.StatusOK, d.Schedules())
}

// bridgeScheduleRequest uses pointers so updates can change only the fields
// the caller supplied instead of resetting unset ones to their zero values.
type bridgeScheduleRequest struct {
	ID           *string         `json:"id"`
	Name         *string         `json:"name"`
	Directory    *string         `json:"directory"`
	Prompt       *string         `json:"prompt"`
	Cron         *string         `json:"cron"`
	Model        *agent.ModelRef `json:"model"`
	Skill        *string         `json:"skill"`
	Enabled      *bool           `json:"enabled"`
	ReuseSession *bool           `json:"reuseSession"`
	SessionID    *string         `json:"sessionId"`
}

func (d *Desktop) handleBridgeSaveSchedule(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		writeBridgeError(w, http.StatusBadRequest, "request body is too large or unreadable")
		return
	}
	var request bridgeScheduleRequest
	if err := json.Unmarshal(raw, &request); err != nil {
		writeBridgeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return
	}
	var task scheduler.Task
	if request.ID != nil {
		if id := strings.TrimSpace(*request.ID); id != "" {
			found := false
			for _, existing := range d.Schedules() {
				if existing.ID == id {
					task = existing
					found = true
					break
				}
			}
			if !found {
				writeBridgeError(w, http.StatusNotFound, "schedule not found")
				return
			}
		}
	}
	if request.Name != nil {
		task.Name = *request.Name
	}
	if request.Directory != nil {
		task.Directory = *request.Directory
	}
	if request.Prompt != nil {
		task.Prompt = *request.Prompt
	}
	if request.Cron != nil {
		task.Cron = *request.Cron
	}
	if request.Model != nil {
		task.Model = *request.Model
	}
	if request.Skill != nil {
		task.Skill = *request.Skill
	}
	if request.Enabled != nil {
		task.Enabled = *request.Enabled
	}
	if request.ReuseSession != nil {
		task.ReuseSession = *request.ReuseSession
	}
	if request.SessionID != nil {
		task.SessionID = *request.SessionID
	}
	if task.ID == "" && request.Enabled == nil {
		task.Enabled = true
	}
	folder, ferr := d.folders.Get(task.Directory)
	if ferr != nil {
		writeBridgeError(w, http.StatusBadRequest, ferr.Error())
		return
	}
	if !folder.Trusted {
		writeBridgeError(w, http.StatusForbidden, "scheduled tasks require a trusted workspace")
		return
	}
	saved, err := d.SaveSchedule(task)
	if err != nil {
		writeBridgeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeBridgeJSON(w, http.StatusOK, saved)
}

func (d *Desktop) handleBridgeDeleteSchedule(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeBridgeError(w, http.StatusBadRequest, "missing schedule id")
		return
	}
	found := false
	for _, task := range d.Schedules() {
		if task.ID == id {
			found = true
			break
		}
	}
	if !found {
		writeBridgeError(w, http.StatusNotFound, "schedule not found")
		return
	}
	if err := d.DeleteSchedule(id); err != nil {
		writeBridgeError(w, http.StatusBadRequest, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
