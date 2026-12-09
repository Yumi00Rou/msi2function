package main

import (
	"embed"
	"log"
	goruntime "runtime"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/menu/keys"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// The frontend must be built first (npm --prefix frontend run build, or
// `wails build`, which runs it); go:embed fails if frontend/dist is missing.
// The internal/... packages do not depend on it, so `go vet ./internal/...`
// and `go test ./internal/...` work without a frontend build.
//
//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := NewApp()
	err := wails.Run(&options.App{
		Title:            "SpatialMetabo",
		Width:            1440,
		Height:           900,
		MinWidth:         1200,
		MinHeight:        760,
		BackgroundColour: &options.RGBA{R: 255, G: 255, B: 255, A: 255},
		AssetServer:      &assetserver.Options{Assets: assets},
		Menu:             buildMenu(app, app.currentSettings().Lang),
		OnStartup:        app.startup,
		OnBeforeClose:    app.beforeClose,
		OnShutdown:       app.shutdown,
		Bind:             []interface{}{app},
		Windows:          &windows.Options{Theme: windows.SystemDefault},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarHiddenInset(),
			// No fixed Appearance: the window follows the system; the page applies
			// the user's light/dark choice itself (Preferences → Appearance, 2026-12-04).
			About: &mac.AboutInfo{
				Title:   "SpatialMetabo " + AppVersion,
				Message: "Mass spectrometry imaging analysis · Shen Lab",
			},
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}

// buildMenu builds the application menu in lang ("zh" | "en"). The Edit
// menu is mandatory on macOS: without it ⌘C / ⌘V / ⌘A do nothing in inputs
// (guide §11.2). Called again by SaveSettings when the language changes.
func buildMenu(app *App, lang string) *menu.Menu {
	t := func(zh, en string) string {
		if lang == "en" {
			return en
		}
		return zh
	}
	emit := func(name string) func(*menu.CallbackData) {
		return func(*menu.CallbackData) { app.emit(name, nil) }
	}
	m := menu.NewMenu()
	isMac := goruntime.GOOS == "darwin"
	if isMac {
		m.Append(menu.AppMenu()) // About, Hide, Quit ⌘Q
	}

	file := m.AddSubmenu(t("文件", "File"))
	file.AddText(t("新建项目", "New Project"), keys.CmdOrCtrl("n"), emit(EventMenuNewProject))
	file.AddText(t("添加数据…", "Add Data…"), keys.CmdOrCtrl("i"), emit(EventMenuAddData))
	file.AddSeparator()
	// Preferences ⌘, lives here because Wails v2's AppMenu role cannot be extended.
	file.AddText(t("首选项…", "Preferences…"), keys.CmdOrCtrl(","), emit(EventMenuPreferences))
	file.AddSeparator()
	file.AddText(t("关闭窗口", "Close Window"), keys.CmdOrCtrl("w"), func(*menu.CallbackData) {
		if app.ctx != nil {
			wruntime.Quit(app.ctx) // single-window app; goes through OnBeforeClose
		}
	})

	if isMac {
		m.Append(menu.EditMenu())
		m.Append(menu.WindowMenu())
	}

	help := m.AddSubmenu(t("帮助", "Help"))
	help.AddText(t("SpatialMetabo 帮助", "SpatialMetabo Help"), keys.Combo("/", keys.CmdOrCtrlKey, keys.ShiftKey), emit(EventMenuHelp))
	return m
}
