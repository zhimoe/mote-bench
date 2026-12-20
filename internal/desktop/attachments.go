package desktop

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/mote"
)

func (d *Desktop) UploadFile(ctx context.Context, dir, id, name, dataBase64 string) (mote.Artifact, error) {
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return mote.Artifact{}, err
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return mote.Artifact{}, errors.New("invalid file data")
	}
	artifact, err := srv.Client().Upload(ctx, id, name, raw)
	d.record(dir, id, "artifact.upload", name, err)
	return artifact, err
}

// PickUpload opens a native file picker and uploads the chosen file.
func (d *Desktop) PickUpload(ctx context.Context, dir, id string) (mote.Artifact, error) {
	if _, err := d.folders.Get(dir); err != nil {
		return mote.Artifact{}, err
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("上传文件", "Upload file"), ButtonLabel: d.nativeLabel("上传", "Upload"),
		DefaultPath: dir, Multiple: false,
	})
	if err != nil || len(paths) == 0 {
		return mote.Artifact{}, err
	}
	return d.UploadAttachment(ctx, dir, id, paths[0])
}

// PickedAttachment is a generic file attachment selected by the user. Images
// are passed to the model inline; other files (text, PDF, binary) are uploaded
// into the session workspace by UploadAttachment and referenced by path, so
// their contents never enter the conversation transcript.
type PickedAttachment struct {
	Name     string `json:"name"`
	MIMEType string `json:"mimeType"`
	Size     int    `json:"size"`
	Path     string `json:"path,omitempty"`
	Image    bool   `json:"image,omitempty"`
	Data     string `json:"data,omitempty"`
}

const maxAttachmentBytes = 8 << 20

func (d *Desktop) readAttachment(path string) (PickedAttachment, error) {
	info, err := os.Stat(path)
	if err != nil {
		return PickedAttachment{}, err
	}
	if !info.Mode().IsRegular() {
		return PickedAttachment{}, errors.New("select a regular file")
	}
	if info.Size() > maxAttachmentBytes {
		return PickedAttachment{}, fmt.Errorf("%s is larger than 8 MiB", filepath.Base(path))
	}
	out := PickedAttachment{Name: filepath.Base(path), Size: int(info.Size()), Path: path}
	if mime, ok := imageMime(path); ok {
		raw, err := os.ReadFile(path)
		if err != nil {
			return PickedAttachment{}, err
		}
		out.MIMEType = mime
		out.Image = true
		out.Data = base64.StdEncoding.EncodeToString(raw)
		return out, nil
	}
	if mime, ok := artifactBinaryMime(path); ok {
		out.MIMEType = mime
		return out, nil
	}
	out.MIMEType = "text/plain"
	switch strings.ToLower(filepath.Ext(path)) {
	case ".json":
		out.MIMEType = "application/json"
	case ".md", ".markdown":
		out.MIMEType = "text/markdown"
	case ".html", ".htm":
		out.MIMEType = "text/html"
	case ".csv", ".tsv":
		out.MIMEType = "text/csv"
	case ".yaml", ".yml", ".xml", ".css", ".js", ".ts", ".py", ".go", ".rs", ".sh", ".sql":
		out.MIMEType = "text/plain"
	}
	return out, nil
}

// UploadAttachment copies a picked file into the session workspace through
// Mote's uploads API. The returned artifact carries a workspace-relative path
// the agent can read with its normal tools; the transcript only receives a
// short attachment manifest instead of the file contents.
func (d *Desktop) UploadAttachment(ctx context.Context, dir, id, path string) (artifact mote.Artifact, opErr error) {
	defer func() { d.record(dir, id, "attachment.upload", filepath.Base(path), opErr) }()
	info, err := os.Stat(path)
	if err != nil {
		return artifact, err
	}
	if !info.Mode().IsRegular() {
		return artifact, errors.New("select a regular file")
	}
	if info.Size() > maxAttachmentBytes {
		return artifact, fmt.Errorf("%s is larger than 8 MiB", filepath.Base(path))
	}
	srv, err := d.serverFor(ctx, dir)
	if err != nil {
		return artifact, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return artifact, err
	}
	artifact, err = srv.Client().Upload(ctx, id, filepath.Base(path), raw)
	if err != nil {
		return mote.Artifact{}, err
	}
	return artifact, nil
}

// PickAttachments opens a native multi-file picker supporting images, PDFs,
// and text/code files.
func (d *Desktop) PickAttachments(ctx context.Context, dir string) ([]PickedAttachment, error) {
	if dir != "" {
		if _, err := d.folders.Get(dir); err != nil {
			return nil, err
		}
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("添加附件", "Attach files"), ButtonLabel: d.nativeLabel("添加", "Attach"),
		DefaultPath: dir, Multiple: true,
	})
	if err != nil || len(paths) == 0 {
		return nil, err
	}
	if len(paths) > 6 {
		return nil, errors.New("at most 6 files can be attached")
	}
	out := make([]PickedAttachment, 0, len(paths))
	for _, p := range paths {
		item, err := d.readAttachment(p)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, nil
}

// FileToAttachment reads one dragged/dropped path as a generic attachment.
func (d *Desktop) FileToAttachment(path string) (PickedAttachment, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return PickedAttachment{}, err
	}
	return d.readAttachment(abs)
}

func imageMime(path string) (string, bool) {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".png":
		return "image/png", true
	case ".jpg", ".jpeg":
		return "image/jpeg", true
	case ".gif":
		return "image/gif", true
	case ".webp":
		return "image/webp", true
	}
	return "", false
}

func (d *Desktop) pickImageFiles(paths []string) ([]mote.ImageAttachment, error) {
	items := make([]mote.ImageAttachment, 0, len(paths))
	for _, path := range paths {
		item, err := d.FileToImageAttachment(path)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

// PickImages opens a native picker and returns up to four base64 image attachments.
func (d *Desktop) PickImages(ctx context.Context, dir string) ([]mote.ImageAttachment, error) {
	if dir != "" {
		if _, err := d.folders.Get(dir); err != nil {
			return nil, err
		}
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: d.nativeLabel("添加图片", "Attach images"), ButtonLabel: d.nativeLabel("添加", "Attach"),
		DefaultPath: dir, Multiple: true,
	})
	if err != nil || len(paths) == 0 {
		return nil, err
	}
	if len(paths) > 4 {
		return nil, errors.New("at most 4 images can be attached")
	}
	return d.pickImageFiles(paths)
}

// FileToImageAttachment reads one image path (from drag & drop) as an inline attachment.
func (d *Desktop) FileToImageAttachment(path string) (mote.ImageAttachment, error) {
	item, err := d.FileToAttachment(path)
	if err != nil {
		return mote.ImageAttachment{}, err
	}
	if !item.Image {
		return mote.ImageAttachment{}, fmt.Errorf("%s is not a PNG, JPEG, GIF, or WebP image", item.Name)
	}
	return mote.ImageAttachment{Name: item.Name, MIMEType: item.MIMEType, Data: item.Data, Path: item.Path}, nil
}
