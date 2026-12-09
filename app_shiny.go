package main

import (
	"path/filepath"

	"msi2function/internal/apperr"
	"msi2function/internal/paths"
	"msi2function/internal/shiny"
)

// Shiny page: registered apps (tools/shiny/shiny_apps.json), see internal/shiny.

// shinyCommand runs tools/shiny/shiny_tool.R with one request file, with the same R
// as the analysis environment (local R in the dev build).
func (a *App) shinyCommand(request string) (string, []string, []string, error) {
	script := filepath.Join(paths.BundledToolsDir(), "shiny", "shiny_tool.R")
	env := []string{"LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8"}
	if d := a.tools.Dev; d != nil {
		if d.RLibs != "" {
			env = append(env, "R_LIBS="+d.RLibs)
		}
		return d.Rscript, []string{"--vanilla", script, request}, env, nil
	}
	if a.tools.Msi() == nil {
		return "", nil, nil, apperr.Msg("请先在「首选项 → 组件」中安装 msidataset 分析环境。")
	}
	return paths.Micromamba(), []string{"run", "-p", a.layout.MsiEnv(), "Rscript", "--vanilla", script, request},
		append(a.layout.MambaEnv(), env...), nil
}

// ShinyList returns every registered app with its state (not_installed, installing,
// stopped, starting, running, failed). Changes arrive as "shiny:status" events.
func (a *App) ShinyList() ([]shiny.Status, error) { return a.shiny.List() }

// ShinyInstall installs an app into its private library (progress is the log).
func (a *App) ShinyInstall(id string) error { return a.shiny.Install(id) }

// ShinyStart starts an app (one instance per app) on a free 127.0.0.1 port.
func (a *App) ShinyStart(id string) (shiny.Status, error) { return a.shiny.Start(id) }

// ShinyStop stops an app and its process tree.
func (a *App) ShinyStop(id string) error {
	a.shiny.Stop(id)
	return nil
}

// ShinyLog returns the app's latest install or start log.
func (a *App) ShinyLog(id string) (string, error) { return a.shiny.Log(id) }
