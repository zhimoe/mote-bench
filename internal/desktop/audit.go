package desktop

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
	"github.com/zhimoe/mote-bench/internal/audit"
)

func (d *Desktop) record(dir, id, action, ref string, err error) {
	result := "ok"
	if err != nil {
		result = "error"
	}
	if d.audit != nil {
		d.audit.Record(dir, id, "user", action, "", result, ref)
	}
}
func (d *Desktop) AuditLog(q audit.Filter) (audit.Page, error) {
	return d.audit.Query(q)
}
func (d *Desktop) ExportAudit(ctx context.Context, q audit.Filter, format string) (string, error) {
	if format != "csv" && format != "jsonl" {
		return "", errors.New("invalid format")
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: "mote-bench-audit." + format})
	if err != nil || path == "" {
		return "", err
	}
	if !strings.EqualFold(filepath.Ext(path), "."+format) {
		path += "." + format
	}
	// Never truncate an existing file, including the live journal.
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", err
	}
	if err = errors.Join(d.audit.Export(q, format, f), f.Close()); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	d.record(q.Directory, q.Session, "audit.export", format, nil)
	return path, nil
}
