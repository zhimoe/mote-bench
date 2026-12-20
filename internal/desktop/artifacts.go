package desktop

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/mote"
)

func (d *Desktop) Artifacts(ctx context.Context, dir, id string) ([]mote.Artifact, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return nil, err
	}
	items, err := srv.Client().Artifacts(ctx, id)
	if items == nil {
		items = []mote.Artifact{}
	}
	return items, err
}

type ArtifactPreview struct {
	Name      string `json:"name"`
	Text      string `json:"text"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
	Size      int    `json:"size"`
	Kind      string `json:"kind"`
	DataURL   string `json:"dataUrl,omitempty"`
}

func isTextName(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".md", ".markdown", ".mdx", ".txt", ".csv", ".tsv", ".json", ".jsonl", ".log", ".yaml", ".yml", ".xml", ".html", ".htm", ".css", ".js", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs", ".sh", ".sql", ".toml", ".ini":
		return true
	}
	return false
}

const artifactMediaLimit = 8 << 20

func artifactBinaryMime(name string) (string, bool) {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png":
		return "image/png", true
	case ".jpg", ".jpeg":
		return "image/jpeg", true
	case ".gif":
		return "image/gif", true
	case ".webp":
		return "image/webp", true
	case ".bmp":
		return "image/bmp", true
	case ".svg":
		return "image/svg+xml", true
	case ".avif":
		return "image/avif", true
	case ".ico":
		return "image/x-icon", true
	case ".pdf":
		return "application/pdf", true
	}
	return "", false
}

func (d *Desktop) ArtifactPreview(ctx context.Context, dir, id, artifactID string) (ArtifactPreview, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return ArtifactPreview{}, err
	}
	data, disposition, err := srv.Client().ArtifactBytes(ctx, id, artifactID)
	if err != nil {
		return ArtifactPreview{}, err
	}
	name := ""
	if _, params, perr := mime.ParseMediaType(disposition); perr == nil {
		name = params["filename"]
	}
	if name == "" {
		if items, aerr := srv.Client().Artifacts(ctx, id); aerr == nil {
			for _, item := range items {
				if item.ID == artifactID {
					name = item.Name
					break
				}
			}
		}
	}
	return previewAttachment(name, data)
}

// WorkspaceAttachment resolves a read-only reference without staging a copy.
func (d *Desktop) WorkspaceAttachment(dir, path string) (PickedAttachment, error) {
	rel, f, err := d.openWorkspaceAttachment(dir, path)
	if err != nil {
		return PickedAttachment{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return PickedAttachment{}, err
	}
	return PickedAttachment{Path: filepath.ToSlash(rel), Name: filepath.Base(rel), Size: int(info.Size())}, nil
}

func (d *Desktop) openWorkspaceAttachment(dir, path string) (string, *os.File, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return "", nil, err
	}
	if filepath.IsAbs(path) {
		// Native pickers may use /var where the registered workspace uses /private/var.
		parent, err := filepath.EvalSymlinks(filepath.Dir(path))
		if err != nil {
			return "", nil, err
		}
		rel, err := filepath.Rel(dir, filepath.Join(parent, filepath.Base(path)))
		if err != nil {
			return "", nil, errors.New("请先将附件放入当前工作区，或切换到可写模式")
		}
		path = rel
	}
	if !filepath.IsLocal(path) {
		return "", nil, errors.New("请先将附件放入当前工作区，或切换到可写模式")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", nil, err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if err != nil {
		return "", nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > maxAttachmentBytes {
		return "", nil, errors.New("请选择工作区内不超过 8 MiB 的普通文件")
	}
	f, err := root.Open(path)
	return filepath.Clean(path), f, err
}

func (d *Desktop) WorkspaceAttachmentPreview(dir, path string) (ArtifactPreview, error) {
	rel, f, err := d.openWorkspaceAttachment(dir, path)
	if err != nil {
		return ArtifactPreview{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxAttachmentBytes+1))
	if err != nil {
		return ArtifactPreview{}, err
	}
	if len(data) > maxAttachmentBytes {
		return ArtifactPreview{}, errors.New("附件超过 8 MiB")
	}
	return previewAttachment(filepath.Base(rel), data)
}

func previewAttachment(name string, data []byte) (ArtifactPreview, error) {
	out := ArtifactPreview{Size: len(data), Name: name}
	ext := strings.ToLower(filepath.Ext(name))
	if mime, ok := artifactBinaryMime(name); ok && len(data) <= artifactMediaLimit {
		if ext == ".svg" {
			out.Kind = "image"
		} else if ext == ".pdf" {
			out.Kind = "pdf"
		} else {
			out.Kind = "image"
		}
		out.DataURL = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)
		return out, nil
	}
	if ext == ".html" || ext == ".htm" {
		out.Kind = "html"
	} else if ext == ".md" || ext == ".markdown" || ext == ".mdx" {
		out.Kind = "markdown"
	} else {
		out.Kind = "text"
	}
	if !utf8.Valid(data) || strings.ContainsRune(string(data), 0) {
		out.Binary = true
		out.Kind = "binary"
		return out, nil
	}
	const limit = 64 << 10
	if len(data) > limit {
		data = data[:limit]
		for !utf8.Valid(data) && len(data) > 0 {
			data = data[:len(data)-1]
		}
		out.Truncated = true
	}
	out.Text = string(data)
	return out, nil
}

func (d *Desktop) SaveArtifact(ctx context.Context, dir, id, artifactID, name string) (string, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return "", err
	}
	data, _, err := srv.Client().ArtifactBytes(ctx, id, artifactID)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(name) == "" {
		name = "artifact"
	}
	path, err := d.saveArtifactDialog(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), DefaultPath: filepath.Base(name)})
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", err
	}
	d.record(dir, id, "artifact.download", artifactID, nil)
	return path, nil
}
