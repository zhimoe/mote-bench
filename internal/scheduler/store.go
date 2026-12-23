package scheduler

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"uuid"

	"github.com/zhimoe/mote-bench/internal/agent"
)

// RunRecord is one entry in a task's run history.
type RunRecord struct {
	StartedAt  int64  `json:"startedAt"`
	DurationMs int64  `json:"durationMs,omitempty"`
	Status     string `json:"status"` // "ok" | "error"
	Error      string `json:"error,omitempty"`
	SessionID  string `json:"sessionId,omitempty"`
}

// Task describes a recurring scheduled Pi prompt.
type Task struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Directory     string         `json:"directory"`
	Prompt        string         `json:"prompt"`
	Cron          string         `json:"cron"`
	Model         agent.ModelRef `json:"model,omitzero"`
	Skill         string         `json:"skill,omitempty"`
	Enabled       bool           `json:"enabled"`
	ReuseSession  bool           `json:"reuseSession,omitzero"`
	SessionID     string         `json:"sessionId,omitempty"`
	LastRunAt     int64          `json:"lastRunAt,omitzero"`
	LastStatus    string         `json:"lastStatus,omitempty"` // "", "running", "ok", "error"
	LastError     string         `json:"lastError,omitempty"`
	LastSessionID string         `json:"lastSessionId,omitempty"`
	NextRunAt     int64          `json:"nextRunAt,omitzero"`
	CreatedAt     int64          `json:"createdAt,omitzero"`
	History       []RunRecord    `json:"history,omitempty"`
}

// Runner executes a scheduled task and returns the session ID used.
type Runner func(ctx context.Context, task Task) (string, error)

// Store persists scheduled tasks and runs due tasks on a background ticker.
type Store struct {
	path     string
	runner   Runner
	onChange func([]Task)
	now      func() time.Time

	mu      sync.Mutex
	tasks   map[string]Task
	running map[string]bool
	lastDue map[string]int64 // task id -> minute bucket (unix minute) already triggered
}

// Open loads schedules from dataDir/schedules.json.
func Open(dataDir string, runner Runner, onChange func([]Task)) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{
		path:     filepath.Join(dataDir, "schedules.json"),
		runner:   runner,
		onChange: onChange,
		now:      time.Now,
		tasks:    make(map[string]Task),
		running:  make(map[string]bool),
		lastDue:  make(map[string]int64),
	}
	raw, err := os.ReadFile(s.path)
	if err == nil && len(strings.TrimSpace(string(raw))) > 0 {
		var list []Task
		if err := json.Unmarshal(raw, &list); err != nil {
			return nil, err
		}
		for _, task := range list {
			if task.ID == "" {
				continue
			}
			// A previous crash could leave a task marked running.
			if task.LastStatus == "running" {
				task.LastStatus = ""
			}
			s.tasks[task.ID] = task
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return s, nil
}

// List returns all tasks sorted by creation time, with NextRunAt computed.
func (s *Store) List() []Task {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.listLocked()
}

func (s *Store) listLocked() []Task {
	now := s.now()
	out := make([]Task, 0, len(s.tasks))
	for _, task := range s.tasks {
		if task.Enabled {
			if sched, err := ParseCron(task.Cron); err == nil {
				if next, err := sched.Next(now); err == nil {
					task.NextRunAt = next.UnixMilli()
				}
			}
		} else {
			task.NextRunAt = 0
		}
		if s.running[task.ID] {
			task.LastStatus = "running"
		}
		out = append(out, task)
	}
	slices.SortFunc(out, func(a, b Task) int {
		return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), strings.Compare(a.ID, b.ID))
	})
	return out
}

// Save creates or updates a scheduled task.
func (s *Store) Save(task Task) (Task, error) {
	task.Name = strings.TrimSpace(task.Name)
	task.Directory = strings.TrimSpace(task.Directory)
	task.Prompt = strings.TrimSpace(task.Prompt)
	task.Cron = strings.TrimSpace(task.Cron)
	task.Skill = strings.TrimSpace(task.Skill)
	if task.Name == "" {
		return Task{}, errors.New("enter a schedule name")
	}
	if task.Directory == "" {
		return Task{}, errors.New("choose a workspace")
	}
	if task.Prompt == "" {
		return Task{}, errors.New("enter a task prompt")
	}
	sched, err := ParseCron(task.Cron)
	if err != nil {
		return Task{}, err
	}
	s.mu.Lock()
	now := s.now()
	if task.ID == "" {
		task.ID = uuid.NewV4().String()
		task.CreatedAt = now.UnixMilli()
	} else if existing, ok := s.tasks[task.ID]; ok {
		task.CreatedAt = existing.CreatedAt
		if task.LastRunAt == 0 {
			task.LastRunAt = existing.LastRunAt
		}
		if task.LastStatus == "" {
			task.LastStatus = existing.LastStatus
		}
		if task.LastError == "" {
			task.LastError = existing.LastError
		}
		if task.LastSessionID == "" {
			task.LastSessionID = existing.LastSessionID
		}
		if task.SessionID == "" && task.ReuseSession {
			task.SessionID = existing.SessionID
		}
		if len(task.History) == 0 {
			task.History = existing.History
		}
	} else {
		task.CreatedAt = now.UnixMilli()
	}
	if task.Enabled {
		if next, err := sched.Next(now); err == nil {
			task.NextRunAt = next.UnixMilli()
		}
	} else {
		task.NextRunAt = 0
	}
	prev, hadPrev := s.tasks[task.ID]
	s.tasks[task.ID] = task
	err = s.saveLocked()
	if err != nil {
		if hadPrev {
			s.tasks[task.ID] = prev
		} else {
			delete(s.tasks, task.ID)
		}
		s.mu.Unlock()
		return Task{}, err
	}
	snapshot := s.listLocked()
	s.mu.Unlock()
	s.notify(snapshot)
	return task, nil
}

// Delete removes a scheduled task by ID.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	prev, hadPrev := s.tasks[id]
	prevDue, hadDue := s.lastDue[id]
	delete(s.tasks, id)
	delete(s.lastDue, id)
	err := s.saveLocked()
	if err != nil {
		if hadPrev {
			s.tasks[id] = prev
		}
		if hadDue {
			s.lastDue[id] = prevDue
		}
		s.mu.Unlock()
		return err
	}
	snapshot := s.listLocked()
	s.mu.Unlock()
	s.notify(snapshot)
	return nil
}

// RunNow triggers a scheduled task immediately in the background.
func (s *Store) RunNow(ctx context.Context, id string) error {
	s.mu.Lock()
	task, ok := s.tasks[id]
	if !ok {
		s.mu.Unlock()
		return errors.New("schedule not found")
	}
	if s.running[id] {
		s.mu.Unlock()
		return errors.New("schedule is already running")
	}
	s.running[id] = true
	task.LastStatus = "running"
	task.LastError = ""
	s.tasks[id] = task
	snapshot := s.listLocked()
	s.mu.Unlock()
	s.notify(snapshot)
	go s.execute(ctx, task)
	return nil
}

// Start runs the background scheduler loop until ctx is canceled.
func (s *Store) Start(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.tick(ctx)
		}
	}
}

func (s *Store) tick(ctx context.Context) {
	now := s.now()
	minuteBucket := now.Truncate(time.Minute).Unix()
	var due []Task
	s.mu.Lock()
	for id, task := range s.tasks {
		if !task.Enabled || s.running[id] || s.lastDue[id] == minuteBucket {
			continue
		}
		sched, err := ParseCron(task.Cron)
		if err != nil {
			continue
		}
		// Check if the current minute matches the cron schedule.
		checkBase := now.Truncate(time.Minute).Add(-time.Minute)
		next, err := sched.Next(checkBase)
		if err != nil || next.Unix() != minuteBucket {
			continue
		}
		s.lastDue[id] = minuteBucket
		s.running[id] = true
		task.LastStatus = "running"
		task.LastError = ""
		s.tasks[id] = task
		due = append(due, task)
	}
	var snapshot []Task
	if len(due) > 0 {
		snapshot = s.listLocked()
	}
	s.mu.Unlock()
	if len(due) > 0 {
		s.notify(snapshot)
		for _, task := range due {
			go s.execute(ctx, task)
		}
	}
}

func (s *Store) execute(ctx context.Context, task Task) {
	started := s.now()
	var sessionID string
	var runErr error
	if s.runner != nil {
		sessionID, runErr = s.runner(ctx, task)
	} else {
		runErr = errors.New("scheduler runner is not configured")
	}
	s.mu.Lock()
	delete(s.running, task.ID)
	if current, ok := s.tasks[task.ID]; ok {
		finished := s.now()
		current.LastRunAt = finished.UnixMilli()
		if sessionID != "" {
			current.LastSessionID = sessionID
			if current.ReuseSession {
				current.SessionID = sessionID
			}
		}
		record := RunRecord{StartedAt: started.UnixMilli(), DurationMs: finished.Sub(started).Milliseconds(), SessionID: sessionID}
		if runErr != nil {
			current.LastStatus = "error"
			current.LastError = runErr.Error()
			record.Status = "error"
			record.Error = runErr.Error()
		} else {
			current.LastStatus = "ok"
			current.LastError = ""
			record.Status = "ok"
		}
		current.History = append(current.History, record)
		if len(current.History) > 20 {
			current.History = current.History[len(current.History)-20:]
		}
		s.tasks[task.ID] = current
		_ = s.saveLocked()
	}
	snapshot := s.listLocked()
	s.mu.Unlock()
	s.notify(snapshot)
}

func (s *Store) notify(snapshot []Task) {
	if s.onChange != nil {
		s.onChange(snapshot)
	}
}

func (s *Store) saveLocked() error {
	list := make([]Task, 0, len(s.tasks))
	for _, task := range s.tasks {
		if task.LastStatus == "running" {
			task.LastStatus = ""
		}
		task.NextRunAt = 0
		list = append(list, task)
	}
	slices.SortFunc(list, func(a, b Task) int {
		return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), strings.Compare(a.ID, b.ID))
	})
	f, err := os.CreateTemp(filepath.Dir(s.path), ".schedules-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := errors.Join(json.MarshalWrite(f, list), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), s.path)
}
