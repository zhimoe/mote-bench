package main

import (
	"context"
	"embed"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"

	"github.com/egoist/mygo"
	_ "github.com/egoist/mygo/locales/zh-Hans"

	"github.com/zhimoe/mote-desk/internal/audit"
	"github.com/zhimoe/mote-desk/internal/checkpoint"
	"github.com/zhimoe/mote-desk/internal/mote"
	"github.com/zhimoe/mote-desk/internal/moteconfig"
	"github.com/zhimoe/mote-desk/internal/scheduler"
	"github.com/zhimoe/mote-desk/internal/terminal"
	"github.com/zhimoe/mote-desk/internal/workspace"
)

//go:embed web/*
var assets embed.FS

var (
	imageDropEvent      = mygo.NewEvent[[]mote.ImageAttachment]("imageDrop")
	attachmentDropEvent = mygo.NewEvent[[]PickedAttachment]("attachmentDrop")
	terminalDataEvent   = mygo.NewEvent[terminal.DataEvent]("terminalData")
	terminalExitEvent   = mygo.NewEvent[terminal.ExitEvent]("terminalExit")
)

func main() {
	dir := strings.TrimSpace(os.Getenv("MOTE_DESK_DATA_DIR"))
	if dir == "" {
		configDir, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		dir = filepath.Join(configDir, "MoteDesk")
		// Migrate data written by earlier builds that used a spaced folder name.
		if _, err := os.Stat(dir); os.IsNotExist(err) {
			legacy := filepath.Join(configDir, "Mote Desk")
			if info, statErr := os.Stat(legacy); statErr == nil && info.IsDir() {
				if renameErr := os.Rename(legacy, dir); renameErr != nil {
					dir = legacy
				}
			}
		}
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		log.Fatal(err)
	}
	mygo.App.SetName("MoteDesk")
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}
	folders, err := workspace.Open(dir)
	if err != nil {
		log.Fatal(err)
	}
	prefs, err := loadPreferences(dir)
	if err != nil {
		log.Fatal(err)
	}
	mygo.App.SetLanguages("zh-Hans", "en")
	setNativeLocale(prefs.language)
	frontend, err := fs.Sub(assets, "web")
	if err != nil {
		log.Fatal(err)
	}
	moteCfg, err := moteconfig.Open()
	if err != nil {
		log.Fatal(err)
	}
	moteManager := mote.NewManager(dir, resourcesDir())
	moteManager.SetBinary(prefs.motePath)

	var bridgeRef atomic.Pointer[scheduleBridge]
	var extraEnvFn func() []string
	moteManager.SetExtraEnv(func() []string {
		if extraEnvFn != nil {
			return extraEnvFn()
		}
		return nil
	})

	journal := audit.Open(dir)
	var desktop *Desktop
	var quitting atomic.Bool
	termManager := terminal.NewManager(
		func(ev terminal.DataEvent) {
			if desktop == nil {
				return
			}
			if win := desktop.currentWindow(); win != nil {
				_ = terminalDataEvent.Emit(win, ev)
			}
		},
		func(ev terminal.ExitEvent) {
			if desktop == nil {
				return
			}
			if win := desktop.currentWindow(); win != nil {
				_ = terminalExitEvent.Emit(win, ev)
			}
		},
	)
	checkpoints, err := checkpoint.Open(dir)
	if err != nil {
		log.Printf("checkpoints: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	watchCtx, watchCancel := context.WithCancel(context.Background())
	desktop = &Desktop{
		dataDir: dir, audit: journal, folders: folders, prefs: prefs, config: moteCfg,
		mote: moteManager, checkpoints: checkpoints, terminals: termManager,
		watchers: make(map[string]*sessionWatcher), watchCtx: watchCtx, watchCancel: watchCancel,
	}
	closeRuntimes := func() {
		cancel()
		watchCancel()
		desktop.StopWatchers()
		if bridge := bridgeRef.Load(); bridge != nil {
			bridge.Close()
		}
		moteManager.CloseAll()
		termManager.CloseAll()
		if checkpoints != nil {
			_ = checkpoints.Close()
		}
	}
	defer closeRuntimes()

	if err := desktop.InstallBundledSkills(resourcesDir()); err != nil {
		log.Printf("bundled skills: %v", err)
	}
	schedules, err := scheduler.Open(dir, desktop.runScheduledTask, func(tasks []scheduler.Task) {
		if win := desktop.currentWindow(); win != nil {
			_ = schedulesEvent.Emit(win, tasks)
		}
	})
	if err != nil {
		log.Printf("schedules: %v", err)
	} else {
		desktop.schedules = schedules
		bridge, bridgeErr := startScheduleBridge(desktop)
		if bridgeErr != nil {
			log.Printf("schedule bridge: %v", bridgeErr)
		} else {
			bridgeRef.Store(bridge)
		}
	}

	extraEnvFn = func() []string {
		env := []string{}
		if bridge := bridgeRef.Load(); bridge != nil {
			env = append(env, bridge.Env()...)
		}
		if toolsDir := bundledToolsDir(resourcesDir()); toolsDir != "" {
			env = append(env, "PATH="+toolsDir+string(os.PathListSeparator)+os.Getenv("PATH"))
		}
		if _, set := os.LookupEnv("AGENT_BROWSER_EXECUTABLE_PATH"); !set {
			if chrome := findChrome(); chrome != "" {
				env = append(env, "AGENT_BROWSER_EXECUTABLE_PATH="+chrome)
			}
		}
		return env
	}

	// MoteDesk defaults to its light theme; tell MyGo so native chrome (the
	// traffic lights, dialogs, scrollbars) matches instead of following a dark
	// system appearance over a light page.
	mygo.Theme.SetSource(mygo.ThemeLight)
	mygo.SetFrontend(frontend)
	mygo.Bind(desktop)
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) { quitting.Store(true) })
	mygo.App.OnQuit(closeRuntimes)
	mygo.App.OnNotificationClick(desktop.OpenNotification)
	mygo.App.OnDidBecomeActive(mygo.ClearNotifications)
	mygo.App.WhenReady(func() {
		if runtime.GOOS == "windows" && !mygo.WebViewAvailable() {
			showWebViewError(desktop)
			mygo.App.Quit()
			return
		}
		if desktop.schedules != nil {
			go desktop.schedules.Start(ctx)
		}
		options := mygo.WindowOptions{
			Title: "MoteDesk", URL: "/",
			Width: 1360, Height: 860, MinWidth: 960, MinHeight: 620,
			BackgroundColor: "light-dark(#f6f5f4, #131314)",
			// Keep the agent timeline, terminal renderer, and streaming UI live
			// even while the window sits behind another app.
			Page: mygo.PageOptions{BackgroundThrottling: mygo.ThrottlingOff},
		}
		if runtime.GOOS == "darwin" {
			// Match niya-desk's native hidden title bar: MyGo positions the
			// classic traffic lights and exposes --mygo-titlebar-* variables.
			options.TitleBarStyle = mygo.TitleBarHidden
			options.TrafficLightPosition = &mygo.Point{X: 12, Y: 16}
		}
		win := mygo.NewWindow(options)
		showWindow := func() {
			if win.IsMinimized() {
				win.Restore()
			}
			win.Show()
			win.Focus()
		}
		win.OnClose(func(e *mygo.CloseEvent) {
			if quitting.Load() {
				return
			}
			e.PreventDefault()
			win.Hide()
		})
		desktop.attachWindow(win)
		desktop.installTray(win)
		win.OnFileDrop(func(event *mygo.FileDropEvent) {
			var images []mote.ImageAttachment
			var files []PickedAttachment
			for _, path := range event.Paths {
				if _, ok := imageMime(path); ok {
					if items, err := desktop.attachFiles(context.Background(), []string{path}); err == nil {
						images = append(images, items...)
					}
					continue
				}
				if item, err := desktop.readAttachment(path); err == nil {
					files = append(files, item)
				}
			}
			if len(images) > 0 {
				_ = imageDropEvent.Emit(win, images)
			}
			if len(files) > 0 {
				_ = attachmentDropEvent.Emit(win, files)
			}
		})
		mygo.App.OnActivate(func(hasVisibleWindows bool) {
			if !hasVisibleWindows && !quitting.Load() {
				showWindow()
			}
		})
		mygo.App.OnSecondInstance(func([]string, string) { showWindow() })
	})
	if err := mygo.App.Run(); err != nil {
		log.Print(err)
	}
}

func resourcesDir() string {
	if dir, err := mygo.App.Path(mygo.PathResources); err == nil && dir != "" {
		if info, statErr := os.Stat(dir); statErr == nil && info.IsDir() {
			return dir
		}
	}
	if cwd, err := os.Getwd(); err == nil {
		return filepath.Join(cwd, "resources")
	}
	return "resources"
}

func showWebViewError(desktop *Desktop) {
	result, err := mygo.Dialog.Message(mygo.MessageOptions{
		Title: "MoteDesk",
		Type:  mygo.MessageError,
		Message: desktop.nativeLabel(
			"请安装 Microsoft Edge WebView2 运行时，然后重新打开 MoteDesk。",
			"Install the Microsoft Edge WebView2 Runtime, then reopen MoteDesk.",
		),
		Buttons:      []string{desktop.nativeLabel("打开下载页", "Open download page"), desktop.nativeLabel("关闭", "Close")},
		CancelButton: 1,
	})
	if err == nil && result.Button == 0 {
		_ = mygo.Shell.OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/")
	}
}

// bundledToolsDir returns the directory holding bundled helper binaries such as
// agent-browser, supporting both the dev tree and the packaged app layout.
func bundledToolsDir(resources string) string {
	for _, dir := range []string{
		filepath.Join(resources, runtime.GOOS+"-"+runtime.GOARCH, "tools"),
		filepath.Join(resources, "tools"),
	} {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return dir
		}
	}
	return ""
}
