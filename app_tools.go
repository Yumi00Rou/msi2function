package main

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/toolsrv"
)

// Stand-alone Tools (Tools page): one R worker holding one imzML dataset.

// toolsDir is the folder with tools_worker.R and msi_tools.R: next to
// run_stage.R in the dev build, otherwise the bundled (read-only) tools tree,
// so an older installed copy of the msi tool never runs stale scripts.
func (a *App) toolsDir() string {
	if d := a.tools.Dev; d != nil && d.RunStage != "" {
		return filepath.Dir(d.RunStage)
	}
	return filepath.Join(a.tools.Bundled, "msidataset")
}

func (a *App) toolsCommand() (string, []string, []string, error) {
	cache := filepath.Join(a.layout.Tools(), "cache", "tools")
	script := filepath.Join(a.toolsDir(), "tools_worker.R")
	env := []string{"LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8"}
	if d := a.tools.Dev; d != nil {
		if d.RLibs != "" {
			env = append(env, "R_LIBS="+d.RLibs)
		}
		return d.Rscript, []string{script, "--cache", cache}, env, nil
	}
	if a.tools.Msi() == nil {
		return "", nil, nil, apperr.Msg("请先在「首选项 → 组件」中安装 msidataset 分析环境。")
	}
	return paths.Micromamba(), []string{"run", "-p", a.layout.MsiEnv(), "Rscript", script, "--cache", cache},
		append(a.layout.MambaEnv(), env...), nil
}

func toolWorkers() int {
	n := goruntime.NumCPU() / 2
	if n < 1 {
		n = 1
	}
	if n > 4 {
		n = 4
	}
	return n
}

// ToolsChooseData opens the native picker for an .imzML file ("" = cancelled).
func (a *App) ToolsChooseData() (string, error) {
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title:   "imzML",
		Filters: []wruntime.FileFilter{{DisplayName: "imzML (*.imzML)", Pattern: "*.imzML;*.imzml"}},
	})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	return path, nil
}

// ibdFor finds the .ibd next to an .imzML (same base name, any case).
func ibdFor(path string) (string, bool) {
	base := strings.TrimSuffix(path, filepath.Ext(path))
	for _, ext := range []string{".ibd", ".IBD", ".Ibd"} {
		if fsutil.Exists(base + ext) {
			return base + ext, true
		}
	}
	return "", false
}

// ToolsLoad reads the dataset in place (nothing is copied). Progress arrives as
// "tools:progress" events; the result describes the dataset.
func (a *App) ToolsLoad(path string) (json.RawMessage, error) {
	if !strings.EqualFold(filepath.Ext(path), ".imzml") {
		return nil, apperr.Msg("请选择 .imzML 文件。")
	}
	if !fsutil.Exists(path) {
		return nil, apperr.Msg("找不到这个文件。")
	}
	if _, ok := ibdFor(path); !ok {
		return nil, apperr.Msg("同一文件夹里没有同名的 .ibd 文件。")
	}
	return a.toolsrv.Load(path, toolWorkers())
}

// ToolsCurrent returns the loaded dataset (path "" when none).
func (a *App) ToolsCurrent() map[string]any {
	path, info := a.toolsrv.Current()
	return map[string]any{"path": path, "info": info}
}

// ToolsRun runs one tool on the loaded dataset.
func (a *App) ToolsRun(cmd string, params json.RawMessage) (json.RawMessage, error) {
	res, err := a.toolsrv.Run(cmd, params, toolWorkers())
	if errors.Is(err, toolsrv.ErrCancelled) {
		return nil, apperr.Msg("已取消。")
	}
	return res, err
}

// ToolsCancel stops the running tool (the dataset is reloaded on the next run).
func (a *App) ToolsCancel() error {
	a.toolsrv.Cancel()
	return nil
}

// ToolsLog returns the worker's recent output for the "Show log" view.
func (a *App) ToolsLog() []string { return a.toolsrv.Log() }

// ToolsCode returns the R script of one tool run (functions + call).
func (a *App) ToolsCode(cmd string, params json.RawMessage) (Script, error) {
	path, _ := a.toolsrv.Current()
	code, err := toolsrv.CodeWith(filepath.Join(a.toolsDir(), "msi_tools.R"), path, a.toolsrv.LoadArgs(), cmd, params)
	if err != nil {
		return Script{}, apperr.New("无法生成 R 代码。", err)
	}
	return Script{Name: "tool_" + cmd + ".R", Code: code, Source: "run"}, nil
}

// SaveBinaryFile asks where to save and writes base64 content ("" = cancelled).
func (a *App) SaveBinaryFile(name, b64 string) (string, error) {
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "", apperr.New("文件保存失败。", err)
	}
	path, err := wruntime.SaveFileDialog(a.ctx, wruntime.SaveDialogOptions{DefaultFilename: name, Title: name})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return "", nil
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return "", apperr.New("文件保存失败。", err)
	}
	return path, nil
}

func (a *App) roiFile(dataset string) string {
	abs, _ := filepath.Abs(dataset)
	h := sha1.Sum([]byte(strings.ToLower(abs)))
	return filepath.Join(a.layout.Tools(), "cache", "rois", hex.EncodeToString(h[:8])+".json")
}

// ToolsLoadROIs returns the ROIs saved for a dataset ([] when none).
func (a *App) ToolsLoadROIs(dataset string) (json.RawMessage, error) {
	b, err := os.ReadFile(a.roiFile(dataset))
	if err != nil || !json.Valid(b) {
		return json.RawMessage("[]"), nil
	}
	return b, nil
}

// ToolsSaveROIs stores the ROIs of a dataset so they come back next time.
func (a *App) ToolsSaveROIs(dataset string, rois json.RawMessage) error {
	if !json.Valid(rois) {
		return apperr.Msg("ROI 数据无效。")
	}
	f := a.roiFile(dataset)
	if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
		return apperr.New("ROI 保存失败。", err)
	}
	if err := fsutil.WriteFileAtomic(f, rois); err != nil {
		return apperr.New("ROI 保存失败。", err)
	}
	return nil
}

// ToolsDemoInfo is the Tools demo: the kidney_tools imzML (read in place, never
// modified) plus its presets, all from <demo_data_dir>/demo_data_tools.
type ToolsDemoInfo struct {
	Path     string          `json:"path"`
	Rois     json.RawMessage `json:"rois"`
	Defaults json.RawMessage `json:"defaults"`
	Mass     json.RawMessage `json:"mass"`
}

// ToolsDemo returns the bundled Tools demo.
func (a *App) ToolsDemo() (ToolsDemoInfo, error) {
	root := filepath.Join(a.demoDir(), "demo_data_tools")
	info := ToolsDemoInfo{Path: filepath.Join(root, "kidney_tools.imzML")}
	if !fsutil.Exists(info.Path) {
		return info, apperr.Msg("示例数据缺失。")
	}
	read := func(name string) json.RawMessage {
		b, err := os.ReadFile(filepath.Join(root, name))
		if err != nil || !json.Valid(b) {
			return json.RawMessage("null")
		}
		return b
	}
	info.Rois, info.Defaults, info.Mass = read("rois_example.json"), read("tool_defaults.json"), read("mass_examples.json")
	return info, nil
}
