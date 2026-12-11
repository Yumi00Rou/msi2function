package exporter

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"msi2function/internal/project"
)

// Parts selects what is exported for one step.
type Parts struct {
	Figures bool `json:"figures"`
	Tables  bool `json:"tables"`
	Code    bool `json:"code"`
	Params  bool `json:"params"`
	Logs    bool `json:"logs"`
}

// Options is the export card (spec §5.2). Steps missing from Steps are not exported.
type Options struct {
	Steps  map[string]Parts `json:"steps"`
	PNG    int              `json:"png"`   // dpi of PNG figures; 0 = no PNG
	SVG    bool             `json:"svg"`   // SVG figures
	PDF    bool             `json:"pdf"`   // PDF figures
	Table  string           `json:"table"` // "csv" (default) or "xlsx"
	Repro  bool             `json:"repro"` // reproducibility bundle
	Report bool             `json:"report"`
	// Dest is the output folder ("" = <project>/exports/<YYYYMMDD_HHMM>).
	// With Zip the result is <Dest>.zip, or Dest itself when it ends in ".zip".
	Dest string `json:"dest"`
	Zip  bool   `json:"zip"`
	// Flat puts every file at the top level (one-step export) instead of
	// per-step sub-folders.
	Flat bool `json:"flat"`
}

// Figure is one chart drawn in the browser: SVG always, PNG (base64,
// rasterised at Options.PNG dpi) when PNG export is on.
type Figure struct {
	Step  string `json:"step"`
	Name  string `json:"name"` // content part of the file name ("volcano")
	Title string `json:"title"`
	SVG   string `json:"svg"`
	PNG   string `json:"png"`
}

// StepInfo is what the app knows about one step.
type StepInfo struct {
	ID     string
	Title  string // English step name
	Status string
	RunID  string // "" when the step has no result to export
	RunDir string
	Code   string // R code of the step ("" = unavailable)
	// Settings are the project's current parameters; Pipeline is the
	// pipeline list of the run's config.json (nil without a run).
	Settings any
	Pipeline json.RawMessage
}

// ToolVersion is one line of tools.yaml in the reproducibility bundle.
type ToolVersion struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Note    string `json:"note,omitempty"`
}

// ToolProviders lets later features (H&E registration tools …) add their
// names and versions to tools.yaml without touching this package.
var (
	toolMu        sync.Mutex
	toolProviders []func(projectDir string) []ToolVersion
)

// RegisterTools adds a provider of external tool versions.
func RegisterTools(f func(projectDir string) []ToolVersion) {
	toolMu.Lock()
	defer toolMu.Unlock()
	toolProviders = append(toolProviders, f)
}

func registeredTools(dir string) []ToolVersion {
	toolMu.Lock()
	ps := append([]func(string) []ToolVersion{}, toolProviders...)
	toolMu.Unlock()
	var out []ToolVersion
	for _, p := range ps {
		out = append(out, p(dir)...)
	}
	return out
}

// Input is everything the job reads besides the run folders.
type Input struct {
	Project    *project.Project
	ProjectDir string
	Steps      []StepInfo // pipeline order
	Pipeline   string     // pipeline.R for the reproducibility bundle
	// SessionInfo runs R's sessionInfo() in the analysis environment.
	SessionInfo func(ctx context.Context) (string, error)
	Tools       []ToolVersion // msidataset, R, reference … (plus RegisterTools)
	AppVersion  string
	Now         time.Time
	Progress    func(fraction float64, stage string)
}

// Result is returned by Finish.
type Result struct {
	Path  string `json:"path"`  // folder or zip file
	Files int    `json:"files"` // files written
}

type figRec struct {
	step, title, name string
	svg               string
	png               []byte // R plots for the report
}

// Job is one export in progress: Begin, AddFigure for each browser figure,
// then Finish (or Abort).
type Job struct {
	in    Input
	opts  Options
	out   sink
	path  string
	used  map[string]bool
	figs  []figRec
	files int
	mu    sync.Mutex
}

// Begin validates the options and opens the output (folder or zip).
func Begin(in Input, opts Options) (*Job, error) {
	if in.Project == nil {
		return nil, errors.New("export: no project")
	}
	if in.Now.IsZero() {
		in.Now = time.Now()
	}
	if opts.Table != "xlsx" {
		opts.Table = "csv"
	}
	if opts.PNG != 0 && (opts.PNG < 72 || opts.PNG > 1200) {
		return nil, fmt.Errorf("export: PNG dpi %d out of range", opts.PNG)
	}
	dest := opts.Dest
	if dest == "" {
		dest = DefaultDest(in.ProjectDir, in.Now)
	}
	j := &Job{in: in, opts: opts, used: map[string]bool{}}
	if opts.Zip {
		p := dest
		if !strings.EqualFold(filepath.Ext(p), ".zip") {
			p = strings.TrimRight(p, `/\`) + ".zip"
		}
		zs, err := newZipSink(p)
		if err != nil {
			return nil, err
		}
		j.out, j.path = zs, p
	} else {
		ds, err := newDirSink(dest)
		if err != nil {
			return nil, err
		}
		j.out, j.path = ds, dest
	}
	return j, nil
}

// DefaultDest is <project>/exports/<YYYYMMDD_HHMM>, with _2, _3 … when taken.
func DefaultDest(projectDir string, now time.Time) string {
	base := filepath.Join(projectDir, "exports", now.Format("20060102_1504"))
	p := base
	for i := 2; exists(p) || exists(p+".zip"); i++ {
		p = fmt.Sprintf("%s_%d", base, i)
	}
	return p
}

func exists(p string) bool { _, err := os.Stat(p); return err == nil }

// Path is the folder or zip being written.
func (j *Job) Path() string { return j.path }

func (j *Job) projectName() string { return j.in.Project.Name }

func (j *Job) step(id string) *StepInfo {
	for i := range j.in.Steps {
		if j.in.Steps[i].ID == id {
			return &j.in.Steps[i]
		}
	}
	return nil
}

// rel is the path of a step file inside the export: 03_differences/<name>.
func (j *Job) rel(stepID, name string) string {
	if j.opts.Flat || stepID == "" {
		return name
	}
	return StepFolder(stepID) + "/" + name
}

// unique returns content (or content_2, …) not yet used for this step.
func (j *Job) unique(stepID, content string) string {
	c := Slug(content, "figure")
	name := c
	for i := 2; j.used[stepID+"|"+name]; i++ {
		name = fmt.Sprintf("%s_%d", c, i)
	}
	j.used[stepID+"|"+name] = true
	return name
}

func (j *Job) write(rel string, data []byte) error {
	if err := j.out.write(rel, data); err != nil {
		return err
	}
	j.files++
	return nil
}

func (j *Job) progress(f float64, stage string) {
	if j.in.Progress != nil {
		j.in.Progress(f, stage)
	}
}

// AddFigure writes one browser figure in the chosen formats and keeps it
// for the report.
func (j *Job) AddFigure(f Figure) error {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.out == nil {
		return errors.New("export: closed")
	}
	parts, ok := j.opts.Steps[f.Step]
	if !ok {
		return nil
	}
	if strings.TrimSpace(f.SVG) == "" {
		return errors.New("export: figure without SVG")
	}
	name := j.unique(f.Step, f.Name)
	if j.opts.Report {
		j.figs = append(j.figs, figRec{step: f.Step, title: f.Title, name: name, svg: f.SVG})
	}
	if !parts.Figures {
		return nil
	}
	base := FileName(j.projectName(), f.Step, name, "")
	base = strings.TrimSuffix(base, ".")
	if j.opts.PNG > 0 && f.PNG != "" {
		raw, err := base64.StdEncoding.DecodeString(stripDataURL(f.PNG))
		if err != nil {
			return fmt.Errorf("figure %s: %w", name, err)
		}
		if b, err := SetPNGDPI(raw, float64(j.opts.PNG)); err == nil {
			raw = b
		}
		if err := j.write(j.rel(f.Step, base+".png"), raw); err != nil {
			return err
		}
	}
	if j.opts.SVG {
		if err := j.write(j.rel(f.Step, base+".svg"), []byte(svgFile(f.SVG))); err != nil {
			return err
		}
	}
	if j.opts.PDF {
		pdf, err := SVGToPDF([]byte(f.SVG))
		if err != nil {
			return fmt.Errorf("figure %s: %w", name, err)
		}
		if err := j.write(j.rel(f.Step, base+".pdf"), pdf); err != nil {
			return err
		}
	}
	return nil
}

func stripDataURL(s string) string {
	if strings.HasPrefix(s, "data:") {
		if i := strings.IndexByte(s, ','); i >= 0 {
			return s[i+1:]
		}
	}
	return s
}

func svgFile(s string) string {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "<?xml") {
		return s + "\n"
	}
	return `<?xml version="1.0" encoding="UTF-8"?>` + "\n" + s + "\n"
}

// Abort stops the export and removes what was written.
func (j *Job) Abort() {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.out != nil {
		j.out.abort()
		j.out = nil
	}
}

// Finish writes R plots, tables, code, parameters, logs, the
// reproducibility bundle and the report, then closes the folder or zip.
func (j *Job) Finish(ctx context.Context) (Result, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.out == nil {
		return Result{}, errors.New("export: closed")
	}
	fail := func(err error) (Result, error) {
		j.out.abort()
		j.out = nil
		return Result{}, err
	}
	ids := make([]string, 0, len(j.opts.Steps))
	for _, s := range j.in.Steps {
		if _, ok := j.opts.Steps[s.ID]; ok {
			ids = append(ids, s.ID)
		}
	}
	total := float64(len(ids) + 3)
	var sheets []Sheet
	var tableSteps []string
	tablesFor := map[string][]reportTable{}
	for i, id := range ids {
		if err := ctx.Err(); err != nil {
			return fail(err)
		}
		st := j.step(id)
		parts := j.opts.Steps[id]
		j.progress(float64(i)/total, "step:"+id)
		sh, tabs, err := j.writeStep(st, parts)
		if err != nil {
			return fail(err)
		}
		if len(sh) > 0 {
			tableSteps = append(tableSteps, id)
		}
		sheets = append(sheets, sh...)
		tablesFor[id] = tabs
	}
	if len(sheets) > 0 {
		var buf bytes.Buffer
		if err := WriteXLSX(&buf, sheets); err != nil {
			return fail(err)
		}
		rel := FileName(j.projectName(), "", "tables", "xlsx")
		if len(tableSteps) == 1 {
			rel = j.rel(tableSteps[0], FileName(j.projectName(), tableSteps[0], "tables", "xlsx"))
		}
		if err := j.write(rel, buf.Bytes()); err != nil {
			return fail(err)
		}
	}
	if j.opts.Repro {
		j.progress(float64(len(ids))/total, "repro")
		if err := j.writeRepro(ctx); err != nil {
			return fail(err)
		}
	}
	if j.opts.Report {
		j.progress(float64(len(ids)+1)/total, "report")
		html := j.report(ids, tablesFor)
		if err := j.write(FileName(j.projectName(), "", "report", "html"), []byte(html)); err != nil {
			return fail(err)
		}
	}
	j.progress(float64(len(ids)+2)/total, "close")
	if err := j.out.close(); err != nil {
		j.out.abort()
		j.out = nil
		return Result{}, err
	}
	j.out = nil
	j.progress(1, "done")
	return Result{Path: j.path, Files: j.files}, nil
}

// reportTable is the head of one table for the report.
type reportTable struct {
	title string
	rows  [][]string
	total int
}

func (j *Job) readManifest(runDir string) (*manifest, error) {
	b, err := os.ReadFile(filepath.Join(runDir, "outputs", "manifest.json"))
	if err != nil {
		return nil, err
	}
	var m manifest
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

type manifest struct {
	Files []struct {
		Name  string `json:"name"`
		Kind  string `json:"kind"`
		Title string `json:"title"`
	} `json:"files"`
}

// safeOutput resolves outputs/<name> and refuses names leaving outputs/.
func safeOutput(runDir, name string) (string, bool) {
	clean := filepath.Clean(filepath.FromSlash(name))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || filepath.VolumeName(clean) != "" {
		return "", false
	}
	return filepath.Join(runDir, "outputs", clean), true
}

func (j *Job) writeStep(st *StepInfo, parts Parts) ([]Sheet, []reportTable, error) {
	pn := j.projectName()
	var sheets []Sheet
	var tabs []reportTable
	hasRun := st.RunID != "" && st.RunDir != ""
	var m *manifest
	if hasRun {
		m, _ = j.readManifest(st.RunDir)
	}
	if m != nil && (parts.Figures || j.opts.Report) {
		for _, f := range m.Files {
			if f.Kind != "plot" || !strings.EqualFold(filepath.Ext(f.Name), ".png") {
				continue
			}
			src, ok := safeOutput(st.RunDir, f.Name)
			if !ok {
				continue
			}
			raw, err := os.ReadFile(src)
			if err != nil {
				continue
			}
			name := j.unique(st.ID, Slug(path.Base(f.Name), "plot")+"_r")
			title := f.Title
			if title == "" {
				title = f.Name
			}
			if j.opts.Report {
				j.figs = append(j.figs, figRec{step: st.ID, title: title + " (R)", name: name, png: raw})
			}
			if !parts.Figures {
				continue
			}
			base := strings.TrimSuffix(FileName(pn, st.ID, name, ""), ".")
			if j.opts.PNG > 0 {
				if err := j.write(j.rel(st.ID, base+".png"), raw); err != nil {
					return nil, nil, err
				}
			}
			if j.opts.SVG || j.opts.PDF {
				svg, err := RasterSVG(raw)
				if err != nil {
					continue
				}
				if j.opts.SVG {
					if err := j.write(j.rel(st.ID, base+".svg"), []byte(svgFile(string(svg)))); err != nil {
						return nil, nil, err
					}
				}
				if j.opts.PDF {
					pdf, err := SVGToPDF(svg)
					if err == nil {
						if err := j.write(j.rel(st.ID, base+".pdf"), pdf); err != nil {
							return nil, nil, err
						}
					}
				}
			}
		}
	}
	if m != nil && (parts.Tables || j.opts.Report) {
		for _, f := range m.Files {
			src, ok := safeOutput(st.RunDir, f.Name)
			if !ok {
				continue
			}
			name := Slug(strings.ReplaceAll(f.Name, "/", "_"), "table")
			switch {
			case f.Kind == "table":
				rows, err := ReadTable(src)
				if err != nil {
					return nil, nil, fmt.Errorf("%s: %w", f.Name, err)
				}
				title := f.Title
				if title == "" {
					title = f.Name
				}
				head := rows
				if len(head) > 16 {
					head = head[:16]
				}
				tabs = append(tabs, reportTable{title: title, rows: head, total: max(0, len(rows)-1)})
				if !parts.Tables {
					continue
				}
				if j.opts.Table == "xlsx" {
					sheets = append(sheets, Sheet{Name: StepNN(st.ID) + "_" + name, Rows: rows})
					continue
				}
				var buf bytes.Buffer
				if err := WriteCSV(&buf, rows); err != nil {
					return nil, nil, err
				}
				if err := j.write(j.rel(st.ID, FileName(pn, st.ID, name, "csv")), buf.Bytes()); err != nil {
					return nil, nil, err
				}
			case f.Kind == "json" && parts.Tables:
				// Data files that are not tables (summary.json, evidence/<k>.json).
				b, err := os.ReadFile(src)
				if err != nil {
					continue
				}
				if err := j.write(j.rel(st.ID, FileName(pn, st.ID, name, "json")), b); err != nil {
					return nil, nil, err
				}
			}
		}
	}
	if parts.Code && st.Code != "" {
		if err := j.write(j.rel(st.ID, FileName(pn, st.ID, "code", "R")), []byte(st.Code)); err != nil {
			return nil, nil, err
		}
	}
	if parts.Params {
		y, err := j.stepParamsYAML(st)
		if err != nil {
			return nil, nil, err
		}
		if err := j.write(j.rel(st.ID, FileName(pn, st.ID, "params", "yaml")), y); err != nil {
			return nil, nil, err
		}
	}
	if parts.Logs && hasRun {
		if b, err := os.ReadFile(filepath.Join(st.RunDir, "run.log")); err == nil {
			if err := j.write(j.rel(st.ID, FileName(pn, st.ID, "run", "log")), b); err != nil {
				return nil, nil, err
			}
		}
	}
	return sheets, tabs, nil
}

func (j *Job) stepParamsYAML(st *StepInfo) ([]byte, error) {
	type doc struct {
		Project    string          `json:"project"`
		Step       string          `json:"step"`
		Title      string          `json:"title"`
		Run        *string         `json:"run"`
		Status     string          `json:"status"`
		Parameters any             `json:"parameters"`
		Pipeline   json.RawMessage `json:"pipeline,omitempty"`
	}
	d := doc{Project: j.projectName(), Step: st.ID, Title: st.Title, Status: st.Status, Parameters: st.Settings, Pipeline: st.Pipeline}
	if st.RunID != "" {
		d.Run = &st.RunID
	}
	y, err := MarshalYAML(d)
	if err != nil {
		return nil, err
	}
	head := "# SpatialMetabo · step " + StepNN(st.ID) + " · " + st.Title + "\n" +
		"# parameters: the project's current settings for this step\n"
	if st.RunID != "" {
		head += "# pipeline: the list passed to msidataset::run_pipeline() by run " + st.RunID + "\n"
	}
	return append([]byte(head), y...), nil
}

// ProjectParamsYAML is params.yaml of the whole project (current settings).
func ProjectParamsYAML(p *project.Project, appVersion string, now time.Time) ([]byte, error) {
	type data struct {
		Format string   `json:"format"`
		Files  []string `json:"files"`
	}
	type doc struct {
		Project  string         `json:"project"`
		ID       string         `json:"id"`
		Exported string         `json:"exported"`
		App      string         `json:"app"`
		Data     *data          `json:"data"`
		Labels   *string        `json:"labels"`
		Params   project.Params `json:"params"`
		Plan     []string       `json:"plan"`
	}
	d := doc{Project: p.Name, ID: p.ID, Exported: now.Format(time.RFC3339), App: "SpatialMetabo " + appVersion, Params: p.EffectiveParams(), Plan: p.Plan}
	if p.Data != nil {
		d.Data = &data{Format: p.Data.Format, Files: p.Data.Files}
	}
	if p.Labels != nil {
		d.Labels = &p.Labels.File
	}
	y, err := MarshalYAML(d)
	if err != nil {
		return nil, err
	}
	return append([]byte("# SpatialMetabo project parameters (current settings)\n"), y...), nil
}

func (j *Job) writeRepro(ctx context.Context) error {
	pn := j.projectName()
	dir := "reproducibility/"
	if j.in.Pipeline != "" {
		if err := j.write(dir+FileName(pn, "", "pipeline", "R"), []byte(j.in.Pipeline)); err != nil {
			return err
		}
	}
	y, err := ProjectParamsYAML(j.in.Project, j.in.AppVersion, j.in.Now)
	if err != nil {
		return err
	}
	if err := j.write(dir+FileName(pn, "", "params", "yaml"), y); err != nil {
		return err
	}
	// sha256 of the input data (imzML/ibd or CSV, m/z list, labels).
	sums, err := Checksums(ctx, j.in.ProjectDir, dataFiles(j.in.Project))
	if err != nil {
		return err
	}
	if err := j.write(dir+"checksums.sha256", []byte(sums)); err != nil {
		return err
	}
	si := "sessionInfo() could not be collected.\n"
	if j.in.SessionInfo != nil {
		if s, err := j.in.SessionInfo(ctx); err == nil {
			si = s
		} else {
			si += err.Error() + "\n"
		}
	}
	if err := j.write(dir+"sessionInfo.txt", []byte(si)); err != nil {
		return err
	}
	tools := append([]ToolVersion{{Name: "SpatialMetabo", Version: j.in.AppVersion}}, j.in.Tools...)
	tools = append(tools, ParseSessionTools(si)...)
	tools = append(tools, registeredTools(j.in.ProjectDir)...)
	type runV struct {
		Step string `json:"step"`
		Run  string `json:"run"`
	}
	runs := []runV{}
	for _, s := range j.in.Steps {
		if s.RunID != "" {
			runs = append(runs, runV{s.ID, s.RunID})
		}
	}
	ty, err := MarshalYAML(struct {
		Tools []ToolVersion `json:"tools"`
		Runs  []runV        `json:"runs"`
	}{dedupeTools(tools), runs})
	if err != nil {
		return err
	}
	return j.write(dir+"tools.yaml", append([]byte("# Software used for this project\n"), ty...))
}

func dedupeTools(in []ToolVersion) []ToolVersion {
	seen := map[string]bool{}
	var out []ToolVersion
	for _, t := range in {
		k := strings.ToLower(t.Name) + "|" + t.Version
		if t.Version == "" || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, t)
	}
	return out
}

// ParseSessionTools reads the R_VERSION= / MSIDATASET_VERSION= lines the
// session-info script prints first.
func ParseSessionTools(si string) []ToolVersion {
	var out []ToolVersion
	for _, line := range strings.Split(si, "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "R_VERSION="):
			out = append(out, ToolVersion{Name: "R", Version: strings.TrimPrefix(line, "R_VERSION=")})
		case strings.HasPrefix(line, "MSIDATASET_VERSION="):
			if v := strings.TrimPrefix(line, "MSIDATASET_VERSION="); v != "" && v != "NA" {
				out = append(out, ToolVersion{Name: "msidataset", Version: v})
			}
		}
	}
	return out
}

func dataFiles(p *project.Project) []string {
	var out []string
	if p.Data != nil {
		out = append(out, p.Data.Files...)
		if p.Data.MzFile != "" {
			out = append(out, p.Data.MzFile)
		}
	}
	if p.Labels != nil && p.Labels.File != "" {
		out = append(out, p.Labels.File)
	}
	sort.Strings(out)
	uniq := out[:0]
	for i, f := range out {
		if i == 0 || f != out[i-1] {
			uniq = append(uniq, f)
		}
	}
	return uniq
}

// Checksums returns "<sha256>  <file>" lines (sha256sum format) for files
// relative to dir; missing files are listed as such.
func Checksums(ctx context.Context, dir string, files []string) (string, error) {
	var b strings.Builder
	for _, f := range files {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		h := sha256.New()
		fh, err := os.Open(filepath.Join(dir, filepath.FromSlash(f)))
		if err != nil {
			fmt.Fprintf(&b, "# missing: %s\n", f)
			continue
		}
		_, err = io.Copy(h, ctxReader{ctx, fh})
		fh.Close()
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&b, "%s  %s\n", hex.EncodeToString(h.Sum(nil)), filepath.ToSlash(f))
	}
	return b.String(), nil
}

type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// ------------------------------------------------------------------ sinks

type sink interface {
	write(rel string, data []byte) error
	close() error
	abort()
}

type dirSink struct {
	root    string
	created bool
}

func newDirSink(root string) (*dirSink, error) {
	created := !exists(root)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, err
	}
	return &dirSink{root: root, created: created}, nil
}

func (d *dirSink) write(rel string, data []byte) error {
	p := filepath.Join(d.root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	return os.WriteFile(p, data, 0o644)
}
func (d *dirSink) close() error { return nil }
func (d *dirSink) abort() {
	if d.created {
		_ = os.RemoveAll(d.root)
	}
}

type zipSink struct {
	path string
	f    *os.File
	z    *zip.Writer
}

func newZipSink(p string) (*zipSink, error) {
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return nil, err
	}
	f, err := os.Create(p + ".partial")
	if err != nil {
		return nil, err
	}
	return &zipSink{path: p, f: f, z: zip.NewWriter(f)}, nil
}

func (z *zipSink) write(rel string, data []byte) error {
	method := zip.Deflate
	switch strings.ToLower(path.Ext(rel)) {
	case ".png", ".xlsx", ".zip", ".jpg":
		method = zip.Store // already compressed
	}
	w, err := z.z.CreateHeader(&zip.FileHeader{Name: rel, Method: method, Modified: time.Now()})
	if err != nil {
		return err
	}
	_, err = w.Write(data)
	return err
}

func (z *zipSink) close() error {
	if err := z.z.Close(); err != nil {
		return err
	}
	if err := z.f.Close(); err != nil {
		return err
	}
	_ = os.Remove(z.path)
	return os.Rename(z.path+".partial", z.path)
}

func (z *zipSink) abort() {
	_ = z.z.Close()
	_ = z.f.Close()
	_ = os.Remove(z.path + ".partial")
}
