package desktop

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/egoist/mygo"
)

type preferencesData struct {
	MotePath string `json:"motePath,omitempty"`
	Language string `json:"language"`
}

type preferences struct {
	motePath string
	mu       sync.Mutex
	path     string
	language string
}

func loadPreferences(dir string) (*preferences, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "preferences.json")
	p := &preferences{path: path, language: "zh-CN"}
	raw, err := os.ReadFile(path)
	if err == nil {
		var data preferencesData
		if err := json.Unmarshal(raw, &data); err != nil {
			return nil, err
		}
		if data.Language == "en" {
			p.language = "en"
		}
		p.motePath = strings.TrimSpace(data.MotePath)
		return p, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return p, nil
}

func (p *preferences) saveLocked() error {
	data, err := json.MarshalIndent(preferencesData{MotePath: p.motePath, Language: p.language}, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	f, err := os.CreateTemp(filepath.Dir(p.path), ".preferences-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), p.path)
}

func (d *Desktop) Language() string {
	if d.prefs == nil {
		return "en"
	}
	d.prefs.mu.Lock()
	defer d.prefs.mu.Unlock()
	return cmp.Or(d.prefs.language, "zh-CN")
}

func (d *Desktop) SetLanguage(language string) error {
	if language != "en" && language != "zh-CN" {
		return errors.New("unsupported language")
	}
	d.prefs.mu.Lock()
	defer d.prefs.mu.Unlock()
	if d.prefs.language == language {
		return nil
	}
	prev := d.prefs.language
	d.prefs.language = language
	if err := d.prefs.saveLocked(); err != nil {
		d.prefs.language = prev
		return err
	}
	setNativeLocale(language)
	return nil
}

func (d *Desktop) MotePath() string {
	if d.prefs == nil {
		return ""
	}
	d.prefs.mu.Lock()
	defer d.prefs.mu.Unlock()
	return d.prefs.motePath
}

func (d *Desktop) nativeLabel(chinese, english string) string {
	if d.Language() == "en" {
		return english
	}
	return chinese
}

func setNativeLocale(language string) {
	if language == "en" {
		mygo.App.SetLocale("en")
	} else {
		mygo.App.SetLocale("zh-Hans")
	}
}

// ChooseMote opens a picker for an external Mote executable. reset=true clears
// the override and falls back to the bundled runtime or PATH.
func (d *Desktop) ChooseMote(ctx context.Context, reset bool) error {
	path := ""
	if !reset {
		files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: mygo.CallerWindow(ctx), Title: "Mote"})
		if err != nil || len(files) == 0 {
			return err
		}
		path = files[0]
	}
	d.prefs.mu.Lock()
	old := d.prefs.motePath
	d.prefs.motePath = path
	if err := d.prefs.saveLocked(); err != nil {
		d.prefs.motePath = old
		d.prefs.mu.Unlock()
		return err
	}
	d.prefs.mu.Unlock()
	d.mote.SetBinary(path)
	if path == "" {
		d.mote.SetBinary(d.prefs.motePath)
	}
	return nil
}

// SetNativeTheme keeps MyGo's native appearance (traffic lights, dialogs and
// window chrome) in sync with the page theme so light pages get light-style
// controls and dark pages get dark-style controls.
func (d *Desktop) SetNativeTheme(theme string) error {
	switch theme {
	case "dark":
		mygo.Theme.SetSource(mygo.ThemeDark)
	case "system":
		mygo.Theme.SetSource(mygo.ThemeSystem)
	default:
		mygo.Theme.SetSource(mygo.ThemeLight)
	}
	return nil
}
