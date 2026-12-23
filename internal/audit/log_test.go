package audit

import (
	"bytes"
	"encoding/csv"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
)

func TestIntegrityAndExport(t *testing.T) {
	dir := t.TempDir()
	l := Open(dir)
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 30 {
				l.Record("private-dir", "private-id", "user", "approval.decision", "write_file", "once", "sensitive-file")
			}
		})
	}
	wg.Wait()
	l.Record("other", "other", "user", "approval.decision", "=cmd()", "reject", "private")
	l = Open(dir)
	q := Filter{Directory: "private-dir", Session: "private-id", Outcome: "once", Search: "WRITE"}
	page, err := l.Query(q)
	if err != nil || !page.More || len(page.Entries) != 100 || page.Total != 121 || page.Entries[0].Seq != 120 {
		t.Fatal(err, page.Total)
	}
	q.Before = page.Entries[99].Seq
	more, err := l.Query(q)
	if err != nil || more.More || len(more.Entries) != 20 || more.Entries[0].Seq != 20 {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err = l.Export(q, "jsonl", &buf); err != nil || strings.Count(buf.String(), "\n") != 120 {
		t.Fatal(err)
	}
	buf.Reset()
	if err = l.Export(Filter{}, "csv", &buf); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"private", "sensitive", "=cmd()"} {
		if strings.Contains(buf.String(), s) {
			t.Fatal("unsafe field")
		}
	}
	records, err := csv.NewReader(&buf).ReadAll()
	if err != nil || len(records) != 122 {
		t.Fatal(err)
	}
	page, err = l.Query(Filter{From: page.Entries[0].At.UnixMilli() + 10000})
	if err != nil || len(page.Entries) > 0 {
		t.Fatal(err)
	}
}
func TestDamage(t *testing.T) {
	for _, what := range []string{"edit", "truncate", "partial", "delete-middle", "swap"} {
		t.Run(what, func(t *testing.T) {
			dir := t.TempDir()
			l := Open(dir)
			for range 3 {
				l.Record("dir", "session", "agent", "tool", "read_file", "ok", "id")
			}
			raw, err := os.ReadFile(l.path)
			if err != nil {
				t.Fatal(err)
			}
			lines := bytes.SplitAfter(raw, []byte("\n"))
			switch what {
			case "edit":
				raw = bytes.Replace(raw, []byte("read_file"), []byte("edit_file"), 1)
			case "truncate":
				raw = bytes.Join(lines[:2], nil)
			case "partial":
				raw = raw[:len(raw)-1]
			case "delete-middle":
				raw = bytes.Join([][]byte{lines[0], lines[2]}, nil)
			case "swap":
				lines[0], lines[1] = lines[1], lines[0]
				raw = bytes.Join(lines, nil)
			}
			if err = os.WriteFile(l.path, raw, 0600); err != nil {
				t.Fatal(err)
			}
			if _, err = l.Query(Filter{}); !errors.Is(err, errCorrupt) {
				t.Fatal("accepted damage", err)
			}
			l = Open(dir)
			l.Record("", "", "system", "test", "", "ok", "")
			if _, err = l.Query(Filter{}); !errors.Is(err, errCorrupt) {
				t.Fatal("accepted damage after restart", err)
			}
			after, err := os.ReadFile(l.path)
			if err != nil || !bytes.Equal(raw, after) {
				t.Fatal("modified damaged log")
			}
		})
	}
}
