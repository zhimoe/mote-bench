package workspace

import (
	"encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

type Folder struct {
	Directory  string `json:"directory"`
	Name       string `json:"name"`
	Trusted    bool   `json:"trusted,omitempty"`
	WorktreeOf string `json:"worktreeOf,omitempty"`
	Branch     string `json:"branch,omitempty"`
}

type Store struct {
	mu      sync.Mutex
	writeMu sync.Mutex
	path    string
	folders []Folder
}

func Open(directory string) (*Store, error) {
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(directory, "workspaces.json")}
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	return s, json.Unmarshal(data, &s.folders)
}

func (s *Store) List() []Folder {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.folders)
}

func (s *Store) Get(path string) (Folder, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, folder := range s.folders {
		if folder.Directory == path {
			return folder, nil
		}
	}
	return Folder{}, errors.New("workspace is not registered")
}

// Dir is the application data directory the store was opened with.
func (s *Store) Dir() string {
	return filepath.Dir(s.path)
}

func (s *Store) Add(path string) (Folder, error) {
	return s.add(path, Folder{})
}

// AddTrusted registers a user-selected folder and trusts it for project
// resources (rules, skills, MCP servers, plugins, project config).
func (s *Store) AddTrusted(path string) (Folder, error) {
	return s.add(path, Folder{Trusted: true})
}

// AddWorktree registers a folder that git created as a worktree of another
// registered workspace.
func (s *Store) AddWorktree(path, parent, branch string) (Folder, error) {
	parent = strings.TrimSpace(parent)
	branch = strings.TrimSpace(branch)
	if parent == "" || branch == "" {
		return Folder{}, errors.New("worktree metadata is incomplete")
	}
	return s.add(path, Folder{WorktreeOf: parent, Branch: branch})
}

func (s *Store) add(path string, folder Folder) (Folder, error) {
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return Folder{}, err
	}
	real, err = filepath.Abs(real)
	if err != nil {
		return Folder{}, err
	}
	info, err := os.Stat(real)
	if err != nil {
		return Folder{}, err
	}
	if !info.IsDir() {
		return Folder{}, errors.New("choose a folder")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, existing := range s.folders {
		if existing.Directory == real {
			if folder.Trusted && !existing.Trusted {
				next := slices.Clone(s.folders)
				next[i].Trusted = true
				if err := s.save(next); err != nil {
					return Folder{}, err
				}
				return next[i], nil
			}
			return existing, nil
		}
	}
	folder.Directory = real
	folder.Name = filepath.Base(real)
	return folder, s.save(append(slices.Clone(s.folders), folder))
}

// TrustExistingDefault trusts workspaces registered before user-selected
// folders became trusted by default. A marker keeps later opt-outs respected.
func (s *Store) TrustExistingDefault() error {
	marker := filepath.Join(s.Dir(), ".workspace-trust-default-v1")
	if _, err := os.Stat(marker); err == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := slices.Clone(s.folders)
	changed := false
	for i := range next {
		if !next[i].Trusted {
			next[i].Trusted = true
			changed = true
		}
	}
	if changed {
		if err := s.save(next); err != nil {
			return err
		}
	}
	return os.WriteFile(marker, []byte("1\n"), 0o600)
}

func (s *Store) Rename(path, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return errors.New("workspace name is empty")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := slices.Clone(s.folders)
	index := slices.IndexFunc(next, func(folder Folder) bool { return folder.Directory == path })
	if index == -1 {
		return errors.New("workspace is not registered")
	}
	next[index].Name = name
	return s.save(next)
}

func (s *Store) SetTrusted(path string, trusted bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := slices.Clone(s.folders)
	index := slices.IndexFunc(next, func(folder Folder) bool { return folder.Directory == path })
	if index == -1 {
		return errors.New("workspace is not registered")
	}
	next[index].Trusted = trusted
	return s.save(next)
}

// Trusted reports whether a workspace may load Pi project resources.
func (s *Store) Trusted(path string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, folder := range s.folders {
		if folder.Directory == path {
			return folder.Trusted
		}
	}
	return false
}

func (s *Store) Remove(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.save(slices.DeleteFunc(slices.Clone(s.folders), func(folder Folder) bool {
		return folder.Directory == path
	}))
}

func (s *Store) save(folders []Folder) error {
	f, err := os.CreateTemp(filepath.Dir(s.path), ".workspaces-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	writeErr := json.MarshalWrite(f, folders)
	closeErr := f.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	if err := os.Rename(f.Name(), s.path); err != nil {
		return err
	}
	s.folders = folders
	return nil
}
