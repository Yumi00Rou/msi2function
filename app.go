package main

// App is the Wails binding object (CONTRACT.md §8). Every exported method is
// callable from the frontend as window.go.main.App.<Method>. Methods return
// quickly; long work runs in goroutines and reports through events. Errors
// are *apperr.Error, whose Error() is the JSON {"message","detail"}.

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"sync"
	"time"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"msi2function/internal/apperr"
	"msi2function/internal/events"
	"msi2function/internal/fsutil"
	"msi2function/internal/hftoken"
	"msi2function/internal/importer"
	"msi2function/internal/paths"
	"msi2function/internal/proc"
	"msi2function/internal/project"
	"msi2function/internal/runner"
	"msi2function/internal/settings"
	"msi2function/internal/shiny"
	"msi2function/internal/sysinfo"
	"msi2function/internal/tools"
	"msi2function/internal/toolsrv"
)

// AppVersion is shown in Env() and About.
const AppVersion = "0.1.0"

// Menu events (additions to CONTRACT.md §8, see docs/GO_BACKEND.md).
const (
	EventMenuNewProject  = "menu:new-project"
	EventMenuAddData     = "menu:add-data"
	EventMenuPreferences = "menu:preferences"
	EventMenuHelp        = "menu:help"
)

type App struct {
	ctx context.Context

	mu       sync.Mutex
	settings settings.Settings
	layout   paths.Layout
	store    *project.Store
	runner   *runner.Runner
	tools    *tools.Manager
	shiny    *shiny.Manager
	toolsrv  *toolsrv.Server

	importMu sync.Mutex
	imports  map[string]context.CancelFunc
}

// NewApp loads settings so the menu language is known before startup.
func NewApp() *App {
	a := &App{imports: map[string]context.CancelFunc{}}
	s, _ := settings.Load("")
	if root := os.Getenv(paths.EnvDataRoot); root != "" {
		s.DataRoot = root
	}
	a.settings = s
	a.configure(s.DataRoot)
	return a
}

// emit forwards to the Wails runtime once the window exists.
func (a *App) emit(name string, payload any) {
	if a.ctx != nil {
		wruntime.EventsEmit(a.ctx, name, payload)
	}
}

// configure (re)builds the data-root dependent services.
func (a *App) configure(root string) {
	l := paths.Layout{Root: root}
	l.Ext = paths.LoadLocations(l.LocationsFile())
	_ = l.Ensure()
	em := events.Func(a.emit)
	a.layout = l
	a.store = project.NewStore(l)
	a.tools = tools.NewManager(l, em, a.currentSettings)
	a.runner = runner.New(l, a.store, em, a.envInfo)
	a.runner.KeepRuns = func() int { return a.currentSettings().HistoryKeep }
	if a.toolsrv != nil {
		a.toolsrv.Close()
	}
	a.toolsrv = &toolsrv.Server{Command: a.toolsCommand, Emit: a.emit}
	if a.shiny != nil {
		a.shiny.StopAll()
	}
	shinyDir := filepath.Join(paths.BundledToolsDir(), "shiny")
	a.shiny = shiny.NewManager(filepath.Join(shinyDir, "shiny_apps.json"), filepath.Join(root, "shiny"), a.shinyCommand, a.emit)
	if d := a.tools.Dev; d != nil {
		// Windows development build: run the real pipeline with a local R.
		a.runner.Command = func(env runner.EnvInfo, configPath, outDir string) (string, []string, []string) {
			return d.Command(env.RefRoot, configPath, outDir)
		}
	}
}

func (a *App) currentSettings() settings.Settings {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.settings
}

// envInfo tells the runner what is installed right now.
func (a *App) envInfo() runner.EnvInfo {
	e := runner.EnvInfo{
		Micromamba: paths.Micromamba(),
		EnvPrefix:  a.layout.MsiEnv(),
		Script:     a.layout.RunStageScript(),
	}
	if s := a.tools.Msi(); s != nil {
		e.MsiInstalled, e.ToolVersion = true, s.Version
	}
	if s := a.tools.Ref(); s != nil {
		e.RefInstalled, e.RefRoot, e.RefVersion = true, s.Root, s.Version
	}
	return e
}

func (a *App) requirements() project.Requirements {
	return project.Requirements{MsiInstalled: a.tools.Msi() != nil, RefInstalled: a.tools.Ref() != nil}
}

func (a *App) view(p *project.Project) *project.Project {
	v := project.View(p, a.requirements())
	v.Dir = a.layout.Project(p.ID)
	if fi, err := os.Stat(filepath.Join(v.Dir, "project.json")); err == nil {
		v.Modified = fi.ModTime().UTC().Format(time.RFC3339)
	}
	return v
}

// ---------------------------------------------------------------- lifecycle

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	a.store.RecoverInterrupted()
	go func() {
		for _, d := range a.store.LeftoverDeleted() {
			purge(d)
		}
	}()
}

// beforeClose asks for confirmation while a job or install runs.
func (a *App) beforeClose(ctx context.Context) (prevent bool) {
	if !a.runner.Busy() && !a.tools.Busy() {
		return false
	}
	zh := a.currentSettings().Lang != "en"
	title, msg, quit, stay := "Quit SpatialMetabo?", "An analysis or installation is still running. Quitting will stop it.", "Quit", "Cancel"
	if zh {
		title, msg, quit, stay = "退出 SpatialMetabo？", "还有分析或安装任务在运行，退出会停止它。", "退出", "取消"
	}
	res, err := wruntime.MessageDialog(ctx, wruntime.MessageDialogOptions{
		Type: wruntime.QuestionDialog, Title: title, Message: msg,
		Buttons: []string{quit, stay}, DefaultButton: stay, CancelButton: stay,
	})
	if err != nil {
		return false
	}
	return res != quit && res != "Yes" && res != "Ok"
}

// shutdown stops every child process (jobs, installs, Shiny).
func (a *App) shutdown(ctx context.Context) {
	a.importMu.Lock()
	for _, c := range a.imports {
		c()
	}
	a.importMu.Unlock()
	_ = a.tools.Cancel("")
	a.toolsrv.Close()
	a.shiny.StopAll()
	a.runner.StopAll()
	proc.KillAll()
	a.flushDeletes()
}

// ---------------------------------------------------------------- projects

func (a *App) ListProjects() ([]*project.Project, error) {
	ps, err := a.store.List()
	if err != nil {
		return nil, err
	}
	out := make([]*project.Project, len(ps))
	for i, p := range ps {
		out[i] = a.view(p)
	}
	return out, nil
}

func (a *App) GetProject(id string) (*project.Project, error) {
	p, err := a.store.Get(id)
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

// CreateProject makes an empty project in location ("" = the default projects folder).
func (a *App) CreateProject(name, location string) (*project.Project, error) {
	p, err := a.store.CreateAt(name, "", location, a.currentSettings().Workers)
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

func (a *App) RenameProject(id, name string) (*project.Project, error) {
	p, err := a.store.Rename(id, name)
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

// OpenProjectFolder shows the project's folder in Explorer / Finder.
func (a *App) OpenProjectFolder(id string) error {
	if _, err := a.store.Get(id); err != nil {
		return err
	}
	dir := a.store.Layout.Project(id)
	if fi, err := os.Stat(dir); err != nil || !fi.IsDir() {
		return apperr.New("找不到项目文件夹。", err)
	}
	if err := proc.OpenFolder(dir); err != nil {
		return apperr.New("无法打开项目文件夹。", err)
	}
	return nil
}

// ensureIdle refuses changes to a project whose job or import is running.
func (a *App) ensureIdle(projectID string) error {
	if j := a.runner.Current(); j != nil && j.ProjectID == projectID {
		return apperr.Msg("这个项目有分析正在运行，请先停止。")
	}
	a.importMu.Lock()
	_, busy := a.imports[projectID]
	a.importMu.Unlock()
	if busy {
		return apperr.Msg("这个项目正在导入数据，请等导入结束。")
	}
	return nil
}

// AddData opens a file dialog (.imzML with its .ibd, or a pixel CSV plus an
// m/z list), copies the files into data/ with import:progress events and
// resolves to the updated project when the copy is complete. Cancelling the
// dialog resolves to the unchanged project.
func (a *App) AddData(projectID string) (*project.Project, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title: a.tr("选择 .imzML 文件或像素表 CSV", "Choose an .imzML file or a pixel CSV"),
		Filters: []wruntime.FileFilter{
			{DisplayName: "imzML / CSV", Pattern: "*.imzML;*.imzml;*.ibd;*.IBD;*.csv"},
		},
	})
	if err != nil {
		return nil, apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return a.view(p), nil
	}
	mzPath := ""
	if strings.EqualFold(filepath.Ext(path), ".csv") {
		mzPath, err = wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
			Title:   a.tr("像素表还需要 m/z 列表：请选择 m/z 列表文件（每行一个 m/z）", "A pixel CSV needs an m/z list: choose the m/z list file (one m/z per line)"),
			Filters: []wruntime.FileFilter{{DisplayName: "m/z list", Pattern: "*.txt;*.tsv;*.csv"}},
		})
		if err != nil || mzPath == "" {
			return a.view(p), nil
		}
	}
	return a.importData(projectID, path, mzPath)
}

// CancelImport stops a running AddData copy (addition to CONTRACT.md §8).
func (a *App) CancelImport(projectID string) error {
	a.importMu.Lock()
	defer a.importMu.Unlock()
	if c, ok := a.imports[projectID]; ok {
		c()
	}
	return nil
}

func (a *App) importData(projectID, path, mzPath string) (*project.Project, error) {
	src, err := importer.Inspect(path)
	if err != nil {
		return nil, err
	}
	if src.Format == "csv" && mzPath != "" {
		if err := checkCSVPair(path, mzPath); err != nil {
			return nil, err
		}
	}
	dataDir := a.layout.ProjectData(projectID)
	if _, _, err := importer.CheckSpace(dataDir, src.Bytes); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.importMu.Lock()
	if _, busy := a.imports[projectID]; busy {
		a.importMu.Unlock()
		cancel()
		return nil, apperr.Msg("这个项目正在导入数据。")
	}
	a.imports[projectID] = cancel
	a.importMu.Unlock()
	defer func() {
		a.importMu.Lock()
		delete(a.imports, projectID)
		a.importMu.Unlock()
		cancel()
	}()

	var last time.Time
	files, err := importer.Copy(ctx, src, dataDir, func(copied, total int64) {
		if now := time.Now(); now.Sub(last) >= 100*time.Millisecond || copied == total {
			last = now
			a.emit(events.ImportProgress, events.ImportProgressPayload{ProjectID: projectID, Copied: copied, Total: total})
		}
	})
	if err != nil {
		return nil, err
	}
	var mzRel string
	if mzPath != "" {
		dst := filepath.Join(dataDir, "mz.txt")
		b, err := os.ReadFile(mzPath)
		if err != nil {
			return nil, apperr.New("m/z 列表文件读不出来。", err)
		}
		if err := fsutil.WriteFileAtomic(dst, b); err != nil {
			return nil, apperr.New("复制 m/z 列表失败。", err)
		}
		mzRel = "data/mz.txt"
	}
	p, err := a.store.Update(projectID, func(p *project.Project) error {
		keep := map[string]bool{}
		var rel []string
		for _, f := range files {
			r := "data/" + filepath.Base(f)
			rel = append(rel, r)
			keep[r] = true
		}
		if p.Data != nil { // remove the previous data files
			for _, old := range p.Data.Files {
				if !keep[old] {
					_ = os.Remove(filepath.Join(a.layout.Project(projectID), filepath.FromSlash(old)))
				}
			}
		}
		p.Data = &project.Data{Format: src.Format, Files: rel, Bytes: src.Bytes, MzFile: mzRel, Polarity: src.Polarity}
		project.MarkStale(p, "s1", true)
		// Ion mode follows the file when it declares one; step 04 can still override it.
		if src.Polarity != "" {
			if p.Params.S4 == nil {
				p.Params.S4 = &project.S4Params{Workers: a.currentSettings().Workers}
			}
			p.Params.S4.IonMode = src.Polarity
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

// ImportLabels opens a TSV dialog, validates x/y/region, copies the file to
// data/labels.tsv and returns the updated project.
func (a *App) ImportLabels(projectID string) (*project.Project, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title:   a.tr("选择区域标注文件（TSV：x、y、region）", "Choose the region-label file (TSV: x, y, region)"),
		Filters: []wruntime.FileFilter{{DisplayName: "TSV", Pattern: "*.tsv;*.txt"}},
	})
	if err != nil {
		return nil, apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return a.view(p), nil
	}
	return a.importLabels(p, path)
}

func (a *App) importLabels(p *project.Project, path string) (*project.Project, error) {
	res, err := importer.ValidateLabels(path, a.dataPixels(p))
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, apperr.New("标注文件读不出来。", err)
	}
	if err := fsutil.WriteFileAtomic(filepath.Join(a.layout.ProjectData(p.ID), "labels.tsv"), b); err != nil {
		return nil, apperr.New("复制标注文件失败。", err)
	}
	q, err := a.store.Update(p.ID, func(q *project.Project) error {
		q.Labels = &project.Labels{File: "data/labels.tsv", Regions: res.Regions}
		if s2 := q.Params.S2; s2 != nil {
			known := map[string]bool{}
			for _, r := range res.Regions {
				known[r.Name] = true
			}
			if !known[s2.Reference] || !known[s2.Comparison] {
				q.Params.S2 = nil // the chosen regions no longer exist
			}
		}
		if q.Params.S2 == nil || q.Params.S2.Reference == "" {
			q.Params.S2 = project.DefaultS2(res.Regions)
		}
		project.MarkStale(q, "s1", true) // labels are part of the config hash
		return nil
	})
	if err != nil {
		return nil, err
	}
	return a.view(q), nil
}

// dataPixels reads "pixels" from the latest s1 summary.json (0 if unknown).
func (a *App) dataPixels(p *project.Project) int {
	st := p.Steps["s1"]
	if st == nil || st.LastRun == "" || (st.Status != project.Done && st.Status != project.Stale) {
		return 0
	}
	var sum struct {
		Pixels int `json:"pixels"`
	}
	if fsutil.ReadJSON(filepath.Join(a.layout.Run(p.ID, st.LastRun), "outputs", "summary.json"), &sum) != nil {
		return 0
	}
	return sum.Pixels
}

// SaveParams stores step parameters (s2, s4) or the run plan ("plan",
// {plan: [...]}) and returns the project with stale steps marked.
func (a *App) SaveParams(projectID, stepID string, params map[string]any) (*project.Project, error) {
	if j := a.runner.Current(); j != nil && j.ProjectID == projectID && stepID != "plan" {
		return nil, apperr.Msg("这个项目有分析正在运行，请先停止再改参数。")
	}
	raw, err := json.Marshal(params)
	if err != nil {
		return nil, apperr.New("参数格式不对。", err)
	}
	p, err := a.store.Update(projectID, func(p *project.Project) error {
		_, err := project.ApplyParams(p, stepID, raw)
		return err
	})
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

// ---------------------------------------------------------------- runs

func (a *App) RunSteps(projectID string, stepIDs []string) (string, error) {
	a.importMu.Lock()
	_, importing := a.imports[projectID]
	a.importMu.Unlock()
	if importing {
		return "", apperr.Msg("这个项目正在导入数据，请等导入结束。")
	}
	// Only steps 04–06 need the reference pack (CONTRACT §9.6, revised
	// 2026-12-08). Steps 01–03 run without it; once it is installed the config
	// hash changes, so the first 04 run recomputes 01–03 inside run_pipeline.
	if !a.referenceInstalled() {
		for _, id := range stepIDs {
			if def, ok := project.Def(id); ok && def.NeedsRef {
				return "", apperr.Msg("第 04–06 步需要先在「首选项 → 组件」中安装参考资源。")
			}
		}
	}
	return a.runner.RunSteps(projectID, stepIDs)
}

func (a *App) referenceInstalled() bool {
	for _, t := range a.tools.List() {
		if t.ID == tools.IDRef {
			return t.Installed
		}
	}
	return false
}

func (a *App) StopRun(jobID string) error { return a.runner.StopRun(jobID) }

// StepHistory lists the kept runs of a step with the parameters that differ from now.
func (a *App) StepHistory(projectID, stepID string) ([]runner.HistoryEntry, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	return runner.StepHistory(a.layout, p, stepID)
}

// RestoreRun makes a kept run the current result of its step (later steps become Outdated).
func (a *App) RestoreRun(projectID, runID string) (*project.Project, error) {
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	p, err := runner.RestoreRun(a.layout, a.store, projectID, runID)
	if err != nil {
		return nil, err
	}
	return a.view(p), nil
}

func (a *App) ListRuns(projectID string) ([]runner.RunInfo, error) {
	return runner.ListRuns(a.layout, projectID)
}

func (a *App) GetRunLog(runID string) ([]string, error) {
	return runner.GetRunLogLines(a.layout, runID)
}

func (a *App) GetResult(runID, name string) (*runner.Result, error) {
	return runner.GetResult(a.layout, runID, name)
}

// ---------------------------------------------------------------- tools

func (a *App) ListTools() ([]tools.Info, error) { return a.tools.List(), nil }

func (a *App) InstallTool(id string) error { return a.tools.Install(id) }

// ChooseReferencePack lets the user pick a local reference pack
// (msidataset-reference-<ver>.tar.gz), stores it as settings.referenceSource
// and returns the path ("" when cancelled). Used until the pack has a
// download URL (guide §7.5).
func (a *App) ChooseReferencePack() (string, error) {
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title:   a.tr("选择参考资源包（msidataset-reference-*.tar.gz）", "Choose the reference pack (msidataset-reference-*.tar.gz)"),
		Filters: []wruntime.FileFilter{{DisplayName: "msidataset reference (.tar.gz)", Pattern: "*.tar.gz;*.tgz;*.gz"}},
	})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return "", nil
	}
	s := a.currentSettings()
	s.ReferenceSource = path
	if _, err := a.SaveSettings(s); err != nil {
		return "", err
	}
	return path, nil
}

func (a *App) UninstallTool(id string) error {
	if a.runner.Busy() {
		return apperr.Msg("有分析正在运行，请先停止再卸载。")
	}
	return a.tools.Uninstall(id)
}

func (a *App) CancelToolJob(toolID string) error { return a.tools.Cancel(toolID) }

// ---------------------------------------------------------------- settings

func (a *App) GetSettings() (settings.Settings, error) { return a.currentSettings(), nil }

// SaveSettings validates and stores s. Changing the data root is refused
// while anything runs; the new root must not contain spaces.
func (a *App) SaveSettings(s settings.Settings) (settings.Settings, error) {
	if err := paths.ValidateDataRoot(s.DataRoot); err != nil {
		return a.currentSettings(), apperr.New("数据目录必须是不含空格的完整路径。", err)
	}
	old := a.currentSettings()
	rootChanged := filepath.Clean(s.DataRoot) != filepath.Clean(old.DataRoot)
	if rootChanged && (a.runner.Busy() || a.tools.Busy()) {
		return old, apperr.Msg("有任务在运行，结束后才能更改数据目录。")
	}
	if err := settings.Save("", s); err != nil {
		return old, apperr.New("首选项保存失败。", err)
	}
	s, _ = settings.Load("")
	a.mu.Lock()
	a.settings = s
	a.mu.Unlock()
	if rootChanged {
		a.shiny.StopAll()
		a.configure(s.DataRoot)
		a.store.RecoverInterrupted()
	}
	if s.Lang != old.Lang && a.ctx != nil {
		wruntime.MenuSetApplicationMenu(a.ctx, buildMenu(a, s.Lang))
		wruntime.MenuUpdateApplicationMenu(a.ctx)
	}
	return s, nil
}

// HFTokenInfo is the Hugging Face token state shown in Preferences. The
// token itself never leaves Go.
type HFTokenInfo struct {
	hftoken.Status
	User string `json:"user,omitempty"`
}

// HFTokenStatus reports whether a token is available and where it came from.
func (a *App) HFTokenStatus() HFTokenInfo { return HFTokenInfo{Status: hftoken.CurrentStatus()} }

// SaveHFToken checks token with Hugging Face, then stores it for
// MSI2Function (0600 file next to settings.json). "" removes the saved token.
func (a *App) SaveHFToken(token string) (HFTokenInfo, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		if err := hftoken.Save(""); err != nil {
			return a.HFTokenStatus(), apperr.New("首选项保存失败。", err)
		}
		return a.HFTokenStatus(), nil
	}
	user, err := hftoken.Whoami(a.ctxOrBackground(), token)
	if errors.Is(err, hftoken.ErrInvalid) {
		return a.HFTokenStatus(), apperr.New("Hugging Face 不认这个 token，请检查是否复制完整、是否已被删除。", err)
	}
	if err != nil {
		return a.HFTokenStatus(), apperr.New("连不上 Hugging Face，无法验证 token，请检查网络后重试。", err)
	}
	if err := hftoken.Save(token); err != nil {
		return a.HFTokenStatus(), apperr.New("首选项保存失败。", err)
	}
	return HFTokenInfo{Status: hftoken.CurrentStatus(), User: user}, nil
}

func (a *App) ctxOrBackground() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

// ChooseFolder opens the native folder picker ("" = cancelled).
func (a *App) ChooseFolder(title string) (string, error) {
	dir, err := wruntime.OpenDirectoryDialog(a.ctx, wruntime.OpenDialogOptions{Title: title, DefaultDirectory: a.layout.Projects()})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	return dir, nil
}

// StorageInfo is the sidebar storage block: App = data root (tools,
// environments, reference, projects) + projects kept elsewhere; Disk = the
// volume holding the data root. Projects holds the size of every project.
type StorageInfo struct {
	App       int64            `json:"app"`
	DiskTotal uint64           `json:"diskTotal"`
	DiskUsed  uint64           `json:"diskUsed"`
	Projects  map[string]int64 `json:"projects"`
}

// StorageInfo walks the data root and every project; the UI calls it in the
// background at start-up and after a project is created, deleted or run.
func (a *App) StorageInfo() (StorageInfo, error) {
	u := StorageInfo{Projects: map[string]int64{}}
	u.App = fsutil.DirSize(a.layout.Root)
	for _, id := range a.layout.ProjectIDs() {
		n := fsutil.DirSize(a.layout.Project(id))
		u.Projects[id] = n
		if a.layout.Ext != nil {
			if _, ext := a.layout.Ext.Get(id); ext {
				u.App += n
			}
		}
	}
	if total, free, err := sysinfo.DiskSpace(a.layout.Root); err == nil {
		u.DiskTotal, u.DiskUsed = total, total-free
	}
	return u, nil
}

// Script is the R code shown in the Workflow R Code tab.
type Script struct {
	Name string `json:"name"` // file name for Download
	Code string `json:"code"`
	// "run" = the parameters of the step's last finished run;
	// "draft" = the current parameters (the step has not run with them yet).
	Source string `json:"source"`
}

func (a *App) scriptConfig(p *project.Project, stepID string) (*runner.Config, string, error) {
	if st := p.Steps[stepID]; st != nil && st.LastRun != "" && (st.Status == project.Done || st.Status == project.Insufficient) {
		var cfg runner.Config
		if err := fsutil.ReadJSON(filepath.Join(a.layout.Run(p.ID, st.LastRun), "config.json"), &cfg); err == nil {
			if v, ok := cfg.Pipeline.Input.Mz.([]any); ok {
				f := make([]float64, 0, len(v))
				for _, x := range v {
					if n, ok := x.(float64); ok {
						f = append(f, n)
					}
				}
				cfg.Pipeline.Input.Mz = f
			}
			return &cfg, "run", nil
		}
	}
	env := a.envInfo()
	ref := env.RefRoot
	if ref == "" {
		ref = filepath.Join(a.layout.Reference(), "<reference pack>")
	}
	cfg, err := runner.BuildConfig(p, stepID, runner.ConfigInput{
		Layout: a.layout, RefRoot: ref, ToolVersion: env.ToolVersion, RefVersion: env.RefVersion, GOOS: goruntime.GOOS,
	})
	return cfg, "draft", err
}

// StepScript returns the R code of one step.
func (a *App) StepScript(projectID, stepID string) (Script, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return Script{}, err
	}
	cfg, src, err := a.scriptConfig(p, stepID)
	if err != nil {
		return Script{}, err
	}
	note := "Parameters: current settings (not run yet)."
	if src == "run" {
		note = "Parameters: run " + p.Steps[stepID].LastRun + "."
	}
	return Script{Name: runner.StepFileName(stepID), Code: runner.StepScript(cfg, note), Source: src}, nil
}

// PipelineScript returns pipeline.R: every step in order with the current settings.
func (a *App) PipelineScript(projectID string) (Script, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return Script{}, err
	}
	env := a.envInfo()
	ref := env.RefRoot
	if ref == "" {
		ref = filepath.Join(a.layout.Reference(), "<reference pack>")
	}
	cfgs := []*runner.Config{}
	for _, d := range project.StepDefs {
		cfg, err := runner.BuildConfig(p, d.ID, runner.ConfigInput{
			Layout: a.layout, RefRoot: ref, ToolVersion: env.ToolVersion, RefVersion: env.RefVersion, GOOS: goruntime.GOOS,
		})
		if err != nil {
			return Script{}, err
		}
		cfgs = append(cfgs, cfg)
	}
	return Script{Name: "pipeline.R", Code: runner.PipelineScript(cfgs, "Parameters: current settings."), Source: "draft"}, nil
}

// SaveTextFile asks where to save and writes content there ("" = cancelled).
func (a *App) SaveTextFile(name, content string) (string, error) {
	path, err := wruntime.SaveFileDialog(a.ctx, wruntime.SaveDialogOptions{DefaultFilename: name, Title: name})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return "", nil
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		return "", apperr.New("文件保存失败。", err)
	}
	return path, nil
}

// DiskUsage is shown in Preferences → Data and storage.
type DiskUsage struct {
	Tools    int64 `json:"tools"`    // tools, envs, reference, micromamba cache
	Projects int64 `json:"projects"` // all projects (data, runs, checkpoints)
}

// DiskUsage walks the data root; it can take a moment on large projects.
func (a *App) DiskUsage() (DiskUsage, error) {
	var u DiskUsage
	for _, d := range []string{a.layout.Tools(), a.layout.Envs(), a.layout.Reference(), a.layout.Mamba()} {
		u.Tools += fsutil.DirSize(d)
	}
	u.Projects = fsutil.DirSize(a.layout.Projects())
	return u, nil
}

// EnvInfo is returned by Env().
type EnvInfo struct {
	Platform        string `json:"platform"`
	Arch            string `json:"arch"`
	Version         string `json:"version"`
	DataRoot        string `json:"dataRoot"`
	MemoryBytes     uint64 `json:"memoryBytes"`
	Micromamba      string `json:"micromamba"`
	MicromambaFound bool   `json:"micromambaFound"`
	SettingsFile    string `json:"settingsFile"`
}

func (a *App) Env() (EnvInfo, error) {
	mm := paths.Micromamba()
	return EnvInfo{
		Platform: goruntime.GOOS, Arch: goruntime.GOARCH, Version: AppVersion,
		DataRoot: a.layout.Root, MemoryBytes: sysinfo.TotalMemory(),
		Micromamba: mm, MicromambaFound: fsutil.Exists(mm), SettingsFile: paths.SettingsFile(),
	}, nil
}

func (a *App) tr(zh, en string) string {
	if a.currentSettings().Lang == "en" {
		return en
	}
	return zh
}
