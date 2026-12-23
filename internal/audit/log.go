// Package audit records host operations. Raw paths, arguments, prompt text,
// model names, credentials and tool output are deliberately not part of Entry.
package audit

import (
	"bufio"
	"crypto/sha256"
	"encoding/csv"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Entry struct {
	Seq       uint64    `json:"seq"`
	At        time.Time `json:"at"`
	Workspace string    `json:"workspace"`
	Session   string    `json:"session"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Tool      string    `json:"tool"`
	Outcome   string    `json:"outcome"`
	Ref       string    `json:"ref"`
	Previous  string    `json:"previous"`
	Hash      string    `json:"hash"`
}

type Filter struct {
	Directory string `json:"directory"`
	Session   string `json:"session"`
	Search    string `json:"search"`
	Outcome   string `json:"outcome"`
	From      int64  `json:"from"`
	Until     int64  `json:"until"`
	Before    uint64 `json:"before"`
}

type Page struct {
	Entries []Entry `json:"entries"`
	More    bool    `json:"more"`
	Total   uint64  `json:"total"`
	Head    string  `json:"head"`
}

type tip struct {
	Seq  uint64
	Hash string
}
type Log struct {
	mu    sync.Mutex
	path  string
	tip   tip
	size  int64
	fault error
}

var label = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_.:-]{0,95}$`)

func safe(s string) string {
	if s == "" || label.MatchString(s) {
		return s
	}
	return "opaque-" + fingerprint(s)
}
func fingerprint(s string) string {
	if s == "" {
		return ""
	}
	h := sha256.Sum256([]byte(s))
	return fmt.Sprintf("%x", h[:12])
}
func digest(e Entry) string {
	e.Hash = ""
	data, err := json.Marshal(e, json.Deterministic(true))
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
func Open(dir string) *Log {
	l := &Log{path: filepath.Join(dir, "audit.jsonl")}
	l.fault = l.scan(nil)
	if l.fault != nil {
		log.Printf("audit: %v", l.fault)
	}
	return l
}

var errCorrupt = errors.New("audit chain verification failed")

func (l *Log) scan(visit func(Entry) error) error {
	var anchor tip
	raw, err := os.ReadFile(l.path + ".head")
	if err == nil {
		if json.Unmarshal(raw, &anchor) != nil || anchor.Seq == 0 || anchor.Hash == "" {
			return errCorrupt
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	f, err := os.Open(l.path)
	if errors.Is(err, os.ErrNotExist) && anchor.Seq == 0 && l.tip.Seq == 0 {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	var current tip
	var size int64
	reader := bufio.NewReader(f)
	for {
		line, err := reader.ReadSlice('\n')
		if errors.Is(err, io.EOF) && len(line) == 0 {
			break
		}
		if err != nil || len(line) > 4096 {
			return errCorrupt
		}
		size += int64(len(line))
		var e Entry
		if json.Unmarshal(line, &e, json.RejectUnknownMembers(true)) != nil || e.Seq != current.Seq+1 || e.Previous != current.Hash || e.Hash == "" || digest(e) != e.Hash {
			return fmt.Errorf("%w at record %d", errCorrupt, current.Seq+1)
		}
		current = tip{e.Seq, e.Hash}
		if current.Seq == anchor.Seq && current != anchor {
			return errCorrupt
		}
		if visit != nil {
			if err = visit(e); err != nil {
				return err
			}
		}
	}
	if current.Seq < anchor.Seq || current.Seq < l.tip.Seq {
		return errCorrupt
	}
	l.tip, l.size = current, size
	if current != anchor {
		return writeJSON(l.path+".head", current)
	}
	return nil
}

// Record serializes writers. Failure freezes the log and is surfaced by Query.
func (l *Log) Record(dir, session, actor, action, tool, outcome, ref string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.fault != nil {
		return
	}
	e := Entry{Seq: l.tip.Seq + 1, At: time.Now().UTC(), Workspace: fingerprint(dir), Session: fingerprint(session), Actor: safe(actor), Action: safe(action), Tool: safe(tool), Outcome: safe(outcome), Ref: fingerprint(ref), Previous: l.tip.Hash}
	e.Hash = digest(e)
	if err := l.append(e); err != nil {
		l.fault = err
		log.Printf("audit: %v", err)
	}
}
func (l *Log) append(e Entry) error {
	raw, err := json.Marshal(e)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(l.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err != nil || info.Size() != l.size {
		f.Close()
		return errCorrupt
	}
	n, err := f.Write(append(raw, '\n'))
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return err
	}
	l.size += int64(n)
	l.tip = tip{e.Seq, e.Hash}
	return writeJSON(l.path+".head", l.tip)
}

func writeJSON(path string, value any) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".audit-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := errors.Join(json.MarshalWrite(f, value), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (l *Log) selectEntries(q Filter, visit func(Entry) error) error {
	if l.fault != nil {
		return l.fault
	}
	dir, id := fingerprint(q.Directory), fingerprint(q.Session)
	term := strings.ToLower(strings.TrimSpace(q.Search))
	err := l.scan(func(e Entry) error {
		ms := e.At.UnixMilli()
		if dir != "" && dir != e.Workspace || id != "" && id != e.Session || q.From != 0 && ms < q.From || q.Until != 0 && ms >= q.Until || q.Before != 0 && e.Seq >= q.Before || q.Outcome != "" && q.Outcome != e.Outcome {
			return nil
		}
		if !strings.Contains(strings.ToLower(strings.Join([]string{e.Action, e.Tool, e.Actor, e.Outcome, e.Session, e.Workspace, e.Ref}, " ")), term) {
			return nil
		}
		return visit(e)
	})
	if errors.Is(err, errCorrupt) {
		l.fault = err
	}
	return err
}

func (l *Log) Query(q Filter) (Page, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var page Page
	const limit = 100
	err := l.selectEntries(q, func(e Entry) error {
		if len(page.Entries) == limit {
			page.More = true
			page.Entries = page.Entries[1:]
		}
		page.Entries = append(page.Entries, e)
		return nil
	})
	if err != nil {
		return Page{}, err
	}
	slices.Reverse(page.Entries)
	page.Total, page.Head = l.tip.Seq, l.tip.Hash
	return page, nil
}

func (l *Log) Export(q Filter, format string, w io.Writer) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	q.Before = 0
	if format == "jsonl" {
		return l.selectEntries(q, func(e Entry) error {
			b, err := json.Marshal(e)
			if err != nil {
				return err
			}
			_, err = w.Write(append(b, '\n'))
			return err
		})
	}
	if format != "csv" {
		return errors.New("unsupported format")
	}
	out := csv.NewWriter(w)
	if err := out.Write([]string{"seq", "at", "workspace", "session", "actor", "action", "tool", "outcome", "ref", "previous", "hash"}); err != nil {
		return err
	}
	err := l.selectEntries(q, func(e Entry) error {
		return out.Write([]string{strconv.FormatUint(e.Seq, 10), e.At.Format(time.RFC3339Nano), e.Workspace, e.Session, e.Actor, e.Action, e.Tool, e.Outcome, e.Ref, e.Previous, e.Hash})
	})
	out.Flush()
	return errors.Join(err, out.Error())
}
