package desktop

import (
	"io/fs"
	"log"

	"github.com/egoist/mygo"
)

var commandEvent = mygo.NewEvent[string]("command")

func (d *Desktop) installTray(win *mygo.Window, frontend fs.FS) {
	show := func() {
		if win.IsMinimized() {
			win.Restore()
		}
		win.Show()
		win.Focus()
	}
	item := func(chinese, english, action string) *mygo.MenuItem {
		return &mygo.MenuItem{Label: d.nativeLabel(chinese, english), Click: func(*mygo.MenuItem, *mygo.Window) {
			show()
			if action != "" {
				_ = commandEvent.Emit(win, action)
			}
		}}
	}
	icon, _ := fs.ReadFile(frontend, "icons/mote-app.png")
	tray, err := mygo.NewTray(mygo.TrayOptions{ID: "mote-bench", Icon: icon, ToolTip: "MoteBench",
		Menu: mygo.NewMenu([]*mygo.MenuItem{
			item("显示工作台", "Show MoteBench", ""), item("新建任务", "New task", "new"),
			item("定时任务", "Automations", "schedules"), item("命令面板", "Commands", "commands"),
			item("设置", "Settings", "settings"), mygo.Separator(), {Role: mygo.RoleQuit},
		}),
	})
	if err != nil {
		log.Print(err)
	} else {
		// On Windows (and Linux panels that support activation), left-clicking
		// or double-clicking the tray icon fires OnClick while right-clicking
		// opens the context menu; macOS opens Menu directly on click.
		tray.OnClick(show)
		mygo.App.OnQuit(tray.Destroy)
	}
	if err := mygo.GlobalShortcut.Register("CmdOrCtrl+Alt+Shift+B", show); err != nil {
		log.Print(err)
	}
}
