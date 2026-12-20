package desktop

import (
	"context"
	"encoding/base64"
	"encoding/json/v2"
	"strings"

	"github.com/egoist/mygo"
)

// notifyRef is the task a desktop notification points at. It is encoded into
// the notification ID so a click still opens the task after the app was
// relaunched from Notification Center.
type notifyRef struct {
	Directory string `json:"directory"`
	Session   string `json:"session"`
}

var notifyOpen = mygo.NewEvent[notifyRef]("openSession")

func notificationID(ref notifyRef) string {
	raw, err := json.Marshal(ref)
	if err != nil {
		return ""
	}
	return "mote-bench:" + base64.RawURLEncoding.EncodeToString(raw)
}

func parseNotificationID(id string) (notifyRef, bool) {
	encoded, ok := strings.CutPrefix(id, "mote-bench:")
	if !ok {
		return notifyRef{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return notifyRef{}, false
	}
	var ref notifyRef
	if json.Unmarshal(raw, &ref) != nil || ref.Directory == "" || ref.Session == "" {
		return notifyRef{}, false
	}
	return ref, true
}

// Notify shows a desktop notification for a task. The frontend decides when a
// task finished or needs attention; the host only owns delivery and the click
// target.
func (d *Desktop) Notify(title, body, directory, session string) error {
	if strings.TrimSpace(session) == "" || !mygo.NotificationsSupported() {
		return nil
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = "MoteBench"
	}
	ref := notifyRef{Directory: directory, Session: session}
	note := mygo.NewNotification(mygo.NotificationOptions{
		ID:    notificationID(ref),
		Title: title,
		Body:  strings.TrimSpace(body),
		Group: "mote-bench",
	})
	return note.ShowContext(context.Background())
}

// Badge sets the Dock or taskbar badge to the number of tasks waiting in the
// inbox. Zero removes it.
func (d *Desktop) Badge(count int) {
	if count < 0 {
		count = 0
	}
	mygo.App.SetBadgeCount(count)
}

// OpenNotification opens the task a notification belongs to. It is registered
// with mygo.App.OnNotificationClick before the app runs, so a notification
// from an earlier run works too.
func (d *Desktop) OpenNotification(id string) {
	ref, ok := parseNotificationID(id)
	if !ok {
		return
	}
	d.windowMu.Lock()
	window := d.window
	ready := d.pageReady
	if window == nil || !ready {
		d.pendingOpen = &ref
	}
	d.windowMu.Unlock()
	if window == nil {
		return
	}
	if window.IsMinimized() {
		window.Restore()
	}
	window.Show()
	window.Focus()
	if !ready {
		return
	}
	_ = notifyOpen.Emit(window, ref)
}

// TakePendingNotification marks the page ready to receive openSession events
// and returns any notification click queued before startup finished.
func (d *Desktop) TakePendingNotification() *notifyRef {
	d.windowMu.Lock()
	d.pageReady = true
	pending := d.pendingOpen
	d.pendingOpen = nil
	d.windowMu.Unlock()
	return pending
}

// attachWindow records the main window once created. Any notification click
// queued during startup is drained by the frontend via TakePendingNotification
// once its openSession listener and workspace list are ready.
func (d *Desktop) attachWindow(window *mygo.Window) {
	d.windowMu.Lock()
	d.window = window
	d.windowMu.Unlock()
}
