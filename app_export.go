package main

// Results export (spec §5, CONTRACT.md §8 "Export"). The frontend renders the
// charts it draws (SVG, plus PNG at the chosen dpi) and streams them to an
// export session; Go writes everything else (R plots, tables, code,
// params.yaml, logs, reproducibility bundle, report) and the folder or zip.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"msi2function/internal/apperr"
	"msi2function/internal/exporter"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/proc"
	"msi2function/internal/project"
	"msi2function/internal/runner"
)

// EventExportProgress carries {id, fraction, stage} while ExportFinish runs.
const EventExportProgress = "export:progress"

type exportSession struct {
	job    *exporter.Job
	cancel context.CancelFunc
	ctx    context.Context
}

var exportJobs = struct {
	sync.Mutex
	m map[string]*exportSession
}{m: map[string]*exportSession{}}

// ExportSession is returned by ExportBegin.
type ExportSession struct {
	ID   string `json:"id"`
	Path string `json:"path"` // folder or .zip being written
}

// ExportBegin opens an export of a project. opts.Dest "" = <project>/exports/<YYYYMMDD_HHMM>;
// any other folder gets a new <project>_<YYYYMMDD_HHMM> sub-folder (or .zip)
// inside it; a path ending in .zip is used as is (one-step export).
func (a *App) ExportBegin(projectID string, opts exporter.Options) (ExportSession, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return ExportSession{}, err
	}
	if len(opts.Steps) == 0 && !opts.Repro && !opts.Report {
		return ExportSession{}, apperr.Msg("没有选择要导出的内容。")
	}
	now := time.Now()
	dir := a.layout.Project(p.ID)
	if opts.Dest != "" && !strings.EqualFold(filepath.Ext(opts.Dest), ".zip") {
		base := filepath.Join(opts.Dest, exporter.SafeName(p.Name, "project")+"_"+now.Format("20060102_1504"))
		dest := base
		for i := 2; fsutil.Exists(dest) || fsutil.Exists(dest+".zip"); i++ {
			dest = base + "_" + strconv.Itoa(i)
		}
		opts.Dest = dest
	}
	in := exporter.Input{
		Project: p, ProjectDir: dir, AppVersion: AppVersion, Now: now,
		Steps: a.exportSteps(p), SessionInfo: a.sessionInfo,
	}
	if opts.Repro {
		if sc, err := a.PipelineScript(p.ID); err == nil {
			in.Pipeline = sc.Code
		}
		env := a.envInfo()
		if env.ToolVersion != "" {
			in.Tools = append(in.Tools, exporter.ToolVersion{Name: "msidataset (analysis environment)", Version: env.ToolVersion})
		}
		if env.RefVersion != "" {
			in.Tools = append(in.Tools, exporter.ToolVersion{Name: "msidataset reference pack", Version: env.RefVersion})
		}
	}
	id := "exp-" + strconv.FormatInt(now.UnixNano(), 36)
	in.Progress = func(f float64, stage string) {
		a.emit(EventExportProgress, map[string]any{"id": id, "fraction": f, "stage": stage})
	}
	job, err := exporter.Begin(in, opts)
	if err != nil {
		return ExportSession{}, apperr.New("无法创建导出文件夹。", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	exportJobs.Lock()
	exportJobs.m[id] = &exportSession{job: job, cancel: cancel, ctx: ctx}
	exportJobs.Unlock()
	return ExportSession{ID: id, Path: job.Path()}, nil
}

func exportGet(id string) (*exportSession, error) {
	exportJobs.Lock()
	defer exportJobs.Unlock()
	s := exportJobs.m[id]
	if s == nil {
		return nil, apperr.Msg("导出已结束或已取消。")
	}
	return s, nil
}

// ExportFigure adds one chart drawn in the browser (SVG, and PNG when PNG export is on).
func (a *App) ExportFigure(id string, fig exporter.Figure) error {
	s, err := exportGet(id)
	if err != nil {
		return err
	}
	if err := s.job.AddFigure(fig); err != nil {
		return apperr.New("图表导出失败。", err)
	}
	return nil
}

// ExportFinish writes the remaining files and closes the folder or zip;
// progress arrives as export:progress events.
func (a *App) ExportFinish(id string) (exporter.Result, error) {
	s, err := exportGet(id)
	if err != nil {
		return exporter.Result{}, err
	}
	defer func() {
		exportJobs.Lock()
		delete(exportJobs.m, id)
		exportJobs.Unlock()
		s.cancel()
	}()
	res, err := s.job.Finish(s.ctx)
	if err != nil {
		if s.ctx.Err() != nil {
			return exporter.Result{}, apperr.Msg("导出已取消。")
		}
		return exporter.Result{}, apperr.New("导出失败。", err)
	}
	return res, nil
}

// ExportCancel stops an export and removes what it wrote.
func (a *App) ExportCancel(id string) error {
	exportJobs.Lock()
	s := exportJobs.m[id]
	delete(exportJobs.m, id)
	exportJobs.Unlock()
	if s != nil {
		s.cancel()
		s.job.Abort()
	}
	return nil
}

// ExportChooseZip asks where to save a zip ("" = cancelled).
func (a *App) ExportChooseZip(name string) (string, error) {
	path, err := wruntime.SaveFileDialog(a.ctx, wruntime.SaveDialogOptions{
		DefaultFilename: name, Title: name,
		Filters: []wruntime.FileFilter{{DisplayName: "Zip (*.zip)", Pattern: "*.zip"}},
	})
	if err != nil {
		return "", apperr.New("无法打开文件对话框。", err)
	}
	if path != "" && !strings.EqualFold(filepath.Ext(path), ".zip") {
		path += ".zip"
	}
	return path, nil
}

// ShowPath shows a folder (or the folder holding a file) in Explorer / Finder.
func (a *App) ShowPath(path string) error {
	fi, err := os.Stat(path)
	if err != nil {
		return apperr.New("找不到导出的文件。", err)
	}
	if !fi.IsDir() {
		path = filepath.Dir(path)
	}
	if err := proc.OpenFolder(path); err != nil {
		return apperr.New("无法打开文件夹。", err)
	}
	return nil
}

// SaveFigurePDF converts an SVG figure to PDF and asks where to save it.
func (a *App) SaveFigurePDF(name, svg string) (string, error) {
	pdf, err := exporter.SVGToPDF([]byte(svg))
	if err != nil {
		return "", apperr.New("PDF 生成失败。", err)
	}
	return a.saveBytes(name, pdf)
}

// SaveTable exports a whole result table (not only the rows the UI shows)
// as CSV or XLSX ("" = cancelled).
func (a *App) SaveTable(runID, name, format, fileName string) (string, error) {
	projectID, err := runner.FindRun(a.layout, runID)
	if err != nil {
		return "", err
	}
	clean := filepath.Clean(filepath.FromSlash(name))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || filepath.VolumeName(clean) != "" {
		return "", apperr.Msg("结果文件名不合法。")
	}
	rows, err := exporter.ReadTable(filepath.Join(a.layout.Run(projectID, runID), "outputs", clean))
	if err != nil {
		return "", apperr.New("结果表读不出来。", err)
	}
	var buf bytes.Buffer
	if format == "xlsx" {
		err = exporter.WriteXLSX(&buf, []exporter.Sheet{{Name: exporter.Slug(name, "table"), Rows: rows}})
	} else {
		err = exporter.WriteCSV(&buf, rows)
	}
	if err != nil {
		return "", apperr.New("文件保存失败。", err)
	}
	return a.saveBytes(fileName, buf.Bytes())
}

func (a *App) saveBytes(name string, data []byte) (string, error) {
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

// exportSteps describes every step: result run, R code and parameters.
func (a *App) exportSteps(p *project.Project) []exporter.StepInfo {
	var params map[string]json.RawMessage
	if b, err := json.Marshal(p.EffectiveParams()); err == nil {
		_ = json.Unmarshal(b, &params)
	}
	out := []exporter.StepInfo{}
	for i, d := range project.StepDefs {
		st := exporter.StepInfo{ID: d.ID, Title: runner.StepTitle[d.ID], Status: string(project.Ready)}
		if s := p.Steps[d.ID]; s != nil {
			st.Status = string(s.Status)
			if s.LastRun != "" && (s.Status == project.Done || s.Status == project.Insufficient || s.Status == project.Stale) {
				st.RunID = s.LastRun
				st.RunDir = a.layout.Run(p.ID, s.LastRun)
				var cfg struct {
					Pipeline json.RawMessage `json:"pipeline"`
				}
				if fsutil.ReadJSON(filepath.Join(st.RunDir, "config.json"), &cfg) == nil {
					st.Pipeline = cfg.Pipeline
				}
			}
		}
		// The step's settings: its own parameters and those of earlier steps,
		// which it depends on (e.g. step 03 uses the regions of step 02).
		var b strings.Builder
		b.WriteString("{")
		n := 0
		for _, e := range project.StepDefs[:i+1] {
			if raw, ok := params[e.ID]; ok && string(raw) != "null" {
				if n > 0 {
					b.WriteString(",")
				}
				k, _ := json.Marshal(e.ID)
				b.Write(k)
				b.WriteString(":")
				b.Write(raw)
				n++
			}
		}
		b.WriteString("}")
		st.Settings = json.RawMessage(b.String())
		if sc, err := a.StepScript(p.ID, d.ID); err == nil {
			st.Code = sc.Code
		}
		out = append(out, st)
	}
	return out
}

// sessionInfoScript prints R and msidataset versions first (parsed into
// tools.yaml), then sessionInfo() with msidataset attached. One line: on
// Windows Rscript -e drops everything after the first newline.
var sessionInfoScript = strings.Join([]string{
	`v <- tryCatch(as.character(utils::packageVersion("msidataset")), error = function(e) "NA")`,
	`cat("R_VERSION=", R.version.string, "\n", sep = "")`,
	`cat("MSIDATASET_VERSION=", v, "\n", sep = "")`,
	`cat("----\n")`,
	`suppressPackageStartupMessages(try(library(msidataset), silent = TRUE))`,
	`print(utils::sessionInfo())`,
}, "; ")

// sessionInfo runs sessionInfo() with the analysis environment's R (the
// dev build's MSI2FUNCTION_RSCRIPT, otherwise micromamba's env), 2 minutes max.
func (a *App) sessionInfo(ctx context.Context) (string, error) {
	var name string
	var args, env []string
	if d := a.tools.Dev; d != nil {
		name, args = d.Rscript, []string{"-e", sessionInfoScript}
		if d.RLibs != "" {
			env = append(env, "R_LIBS="+d.RLibs)
		}
	} else {
		if a.tools.Msi() == nil {
			return "", fmt.Errorf("the msidataset analysis environment is not installed")
		}
		name = paths.Micromamba()
		args = []string{"run", "-p", a.layout.MsiEnv(), "Rscript", "-e", sessionInfoScript}
		env = a.layout.MambaEnv()
	}
	env = append(env, "LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8")
	var out bytes.Buffer
	cmd := exec.Command(name, args...)
	cmd.Env = append(os.Environ(), env...)
	cmd.Stdout, cmd.Stderr = &out, &out
	pr, err := proc.Start(cmd)
	if err != nil {
		return "", err
	}
	timer := time.NewTimer(2 * time.Minute)
	defer timer.Stop()
	select {
	case <-pr.Done():
	case <-ctx.Done():
		pr.Stop()
		return "", ctx.Err()
	case <-timer.C:
		pr.Stop()
		return "", fmt.Errorf("sessionInfo() did not finish within 2 minutes")
	}
	code, _ := pr.Wait()
	s := strings.ReplaceAll(out.String(), "\r\n", "\n")
	if code != 0 {
		return "", fmt.Errorf("Rscript exit %d: %s", code, strings.TrimSpace(s))
	}
	header := fmt.Sprintf("# R session of the analysis environment (%s/%s), collected %s\n", goruntime.GOOS, goruntime.GOARCH, time.Now().Format(time.RFC3339))
	return header + s, nil
}
