package main

// Step 02 "Regions": three ways to define regions (segmentation with the
// Tools worker, imported labels, H&E registration in app_he.go), one output:
// regions/labels.tsv (one label per data pixel) and regions/regions.tsv, plus
// region edits (rename, merge) applied on top of regions/labels_raw.tsv.

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/project"
	"msi2function/internal/regions"
	"msi2function/internal/toolsrv"
)

func (a *App) projectFile(id, rel string) string {
	return filepath.Join(a.layout.Project(id), filepath.FromSlash(rel))
}

// projectInput is the project's data file for the Tools worker: the .imzML,
// or the pixel CSV with its m/z list ({"mz": file or values}).
func (a *App) projectInput(p *project.Project) (string, map[string]any, error) {
	if p.Data == nil || len(p.Data.Files) == 0 {
		return "", nil, apperr.Msg("请先在第 01 步添加数据。")
	}
	path := a.projectFile(p.ID, p.Data.Files[0])
	if p.Data.Format != "csv" {
		for _, f := range p.Data.Files { // the .imzML of the pair
			if strings.EqualFold(filepath.Ext(f), ".imzml") {
				path = a.projectFile(p.ID, f)
			}
		}
		return path, nil, nil
	}
	switch {
	case len(p.Data.Mz) > 0:
		return path, map[string]any{"mz": p.Data.Mz}, nil
	case p.Data.MzFile != "":
		return path, map[string]any{"mz": a.projectFile(p.ID, p.Data.MzFile)}, nil
	}
	return "", nil, apperr.Msg("像素表 CSV 需要同时提供 m/z 列表，请在第 01 步补上。")
}

// projectCoords reads (or takes from the cache) the data pixel coordinates.
func (a *App) projectCoords(p *project.Project) (*regions.Coords, error) {
	path, _, err := a.projectInput(p)
	if err != nil {
		return nil, err
	}
	return regions.Load(path, p.Data.Format, a.projectFile(p.ID, regions.CoordsCache))
}

// RegionsInfo is what the step-02 panel needs besides the project.
type RegionsInfo struct {
	// Grid is the data grid (bounding box of the data coordinates); nil
	// without data, GridError says why it could not be read.
	Grid      *regions.Grid `json:"grid"`
	GridError string        `json:"gridError,omitempty"`
	// Segmentation is the last segmentation {params, result} when the
	// regions come from one (null otherwise).
	Segmentation json.RawMessage `json:"segmentation"`
}

// RegionsInfo returns the data grid and the saved segmentation of a project.
func (a *App) RegionsInfo(projectID string) (RegionsInfo, error) {
	info := RegionsInfo{Segmentation: json.RawMessage("null")}
	p, err := a.store.Get(projectID)
	if err != nil {
		return info, err
	}
	if p.Data != nil {
		if c, err := a.projectCoords(p); err != nil {
			info.GridError = apperr.MessageOf(err)
		} else {
			g := c.Grid()
			info.Grid = &g
		}
	}
	if p.Labels != nil && p.Labels.Method == project.MethodSegmentation {
		if b, err := os.ReadFile(a.projectFile(p.ID, regions.SegFile)); err == nil && json.Valid(b) {
			info.Segmentation = b
		}
	}
	return info, nil
}

// importLabels makes a label table or image the project's regions.
func (a *App) importLabels(p *project.Project, path string) (*project.Project, error) {
	c, err := a.projectCoords(p)
	if err != nil {
		return nil, err
	}
	asg, err := regions.ReadLabels(path, c)
	if err != nil {
		return nil, err
	}
	_ = os.Remove(a.projectFile(p.ID, regions.SegFile))
	return a.applyAssignment(p.ID, c, asg, project.MethodImport, filepath.Base(path), nil)
}

// applyAssignment writes labels_raw.tsv, labels.tsv and regions.tsv for a new
// set of raw labels (edits start empty) and stores them in the project.
func (a *App) applyAssignment(id string, c *regions.Coords, asg *regions.Assignment, method, source string, segParams map[string]any) (*project.Project, error) {
	if err := a.ensureIdle(id); err != nil {
		return nil, err
	}
	rs, unassigned := asg.Regions()
	for _, f := range []struct {
		rel   string
		write func(string) error
	}{
		{regions.LabelsRaw, func(p string) error { return regions.WriteLabels(p, c, asg.Labels) }},
		{regions.LabelsFinal, func(p string) error { return regions.WriteLabels(p, c, asg.Labels) }},
		{regions.RegionsTable, func(p string) error { return regions.WriteRegionTable(p, rs) }},
	} {
		if err := f.write(a.projectFile(id, f.rel)); err != nil {
			return nil, apperr.New("区域文件写入失败。", err)
		}
	}
	q, err := a.store.Update(id, func(q *project.Project) error {
		total := len(c.X)
		q.Labels = &project.Labels{
			File: regions.LabelsFinal, Regions: rs, Method: method, Source: source,
			Raw: regions.LabelsRaw, RawRegions: rs, Unassigned: unassigned, Total: total,
			UnassignedFraction: float64(unassigned) / float64(max(total, 1)), SegParams: segParams,
		}
		known := map[string]bool{}
		for _, r := range rs {
			known[r.Name] = true
		}
		if s2 := q.Params.S2; s2 != nil && (!known[s2.Reference] || !known[s2.Comparison]) {
			q.Params.S2 = nil // the chosen regions no longer exist
		}
		if q.Params.S2 == nil || q.Params.S2.Reference == "" {
			q.Params.S2 = project.DefaultS2(rs)
		}
		if q.Params.S2 == nil {
			q.Params.S2 = &project.S2Params{Exclude: []string{}}
		}
		q.Params.S2.Method = method
		// New regions: define_roi (step 02) onwards. See ApplyParams for why
		// this no longer starts at step 01 (msidataset hashes per stage).
		project.MarkStale(q, "s2", false)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return a.view(q), nil
}

// SetRegionEdits replaces the region edit list (rename / merge, applied in
// order on top of the raw labels), rewrites regions/labels.tsv and
// regions.tsv and carries the reference / comparison / excluded regions over
// to the new names. The frontend keeps the list; undo = the list without its
// last edit.
func (a *App) SetRegionEdits(projectID string, edits []project.RegionEdit) (*project.Project, error) {
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	l := p.Labels
	if l == nil {
		return nil, apperr.Msg("还没有区域，无法编辑。")
	}
	if edits == nil {
		edits = []project.RegionEdit{}
	}
	if reflect.DeepEqual(edits, l.Edits) || (len(edits) == 0 && len(l.Edits) == 0) {
		return a.view(p), nil
	}
	raw, rawRegions := l.Raw, l.RawRegions
	if raw == "" { // project from before region edits: its labels file is the raw one
		raw, rawRegions = l.File, project.WithDefaults(l.Regions)
	}
	final, after, err := regions.ApplyEdits(rawRegions, edits)
	if err != nil {
		return nil, err
	}
	_, before, err := regions.ApplyEdits(rawRegions, l.Edits)
	if err != nil {
		_, before, _ = regions.ApplyEdits(rawRegions, nil)
	}
	if err := regions.RemapLabels(a.projectFile(p.ID, raw), a.projectFile(p.ID, regions.LabelsFinal), after); err != nil {
		return nil, apperr.New("区域文件写入失败。", err)
	}
	if err := regions.WriteRegionTable(a.projectFile(p.ID, regions.RegionsTable), final); err != nil {
		return nil, apperr.New("区域文件写入失败。", err)
	}
	q, err := a.store.Update(projectID, func(q *project.Project) error {
		if q.Labels == nil {
			return apperr.Msg("还没有区域，无法编辑。")
		}
		q.Labels.Raw, q.Labels.RawRegions = raw, rawRegions
		q.Labels.File, q.Labels.Regions, q.Labels.Edits = regions.LabelsFinal, final, edits
		if s2 := regions.ReconcileS2(q.Params.S2, before, after, final); s2 != nil {
			q.Params.S2 = s2
		}
		project.MarkStale(q, "s2", false) // see ApplyParams: regions start at step 02
		return nil
	})
	if err != nil {
		return nil, err
	}
	return a.view(q), nil
}

// ---------------------------------------------------------------- segmentation

// segOutput is the part of mt_segment()'s result that defines the regions.
type segOutput struct {
	Width   int    `json:"width"`
	Height  int    `json:"height"`
	K       int    `json:"k"`
	Method  string `json:"method"`
	Classes []*int `json:"classes"`
}

// SegmentProject runs the Tools segmentation (msi_tools.R mt_segment, same
// parameters as the Segmentation tool) on the project's own data and makes
// the clusters the step-02 regions (cluster_1 … cluster_k). The worker keeps
// the project's data loaded afterwards; the Tools page shows it as its
// dataset (the frontend refreshes ToolsCurrent).
func (a *App) SegmentProject(projectID string, params json.RawMessage) (*project.Project, error) {
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	if !json.Valid(params) {
		return nil, apperr.Msg("分割参数格式不对。")
	}
	path, extra, err := a.projectInput(p)
	if err != nil {
		return nil, err
	}
	c, err := a.projectCoords(p)
	if err != nil {
		return nil, err
	}
	if a.toolsrv.Busy() {
		return nil, apperr.Msg("工具页正在运行工具，请等它结束。")
	}
	res, err := a.toolsrv.RunOn(path, extra, "segment", params, toolWorkers())
	if errors.Is(err, toolsrv.ErrCancelled) {
		return nil, apperr.Msg("已取消。")
	}
	if err != nil {
		return nil, err
	}
	return a.applySegmentation(p.ID, c, params, res)
}

func (a *App) applySegmentation(id string, c *regions.Coords, params, result json.RawMessage) (*project.Project, error) {
	var r segOutput
	if err := json.Unmarshal(result, &r); err != nil {
		return nil, apperr.New("分割结果格式不对。", err)
	}
	asg, err := regions.FromClasses(c, r.Width, r.Height, r.K, r.Classes)
	if err != nil {
		return nil, err
	}
	var pm map[string]any
	if err := json.Unmarshal(params, &pm); err != nil {
		return nil, apperr.New("分割参数格式不对。", err)
	}
	b, _ := json.Marshal(map[string]json.RawMessage{"params": params, "result": result})
	if err := os.MkdirAll(filepath.Dir(a.projectFile(id, regions.SegFile)), 0o755); err != nil {
		return nil, apperr.New("区域文件写入失败。", err)
	}
	if err := fsutil.WriteFileAtomic(a.projectFile(id, regions.SegFile), b); err != nil {
		return nil, apperr.New("区域文件写入失败。", err)
	}
	return a.applyAssignment(id, c, asg, project.MethodSegmentation, fmt.Sprintf("%s · k = %d", r.Method, r.K), pm)
}

// ProjectRef names a project for a picker.
type ProjectRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ToolsMatchingProjects lists the projects whose data is the file loaded in
// the Tools page (same size and name, or same content).
func (a *App) ToolsMatchingProjects() ([]ProjectRef, error) {
	out := []ProjectRef{}
	path, _ := a.toolsrv.Current()
	if path == "" {
		return out, nil
	}
	ps, err := a.store.List()
	if err != nil {
		return out, err
	}
	for _, p := range ps {
		if q, _, err := a.projectInput(p); err == nil && sameDataFile(path, q) {
			out = append(out, ProjectRef{ID: p.ID, Name: p.Name})
		}
	}
	return out, nil
}

// ToolsSendSegmentation makes a Tools segmentation result (params and
// result as the Segmentation tool ran them) the regions of a project whose
// data is the same file as the Tools dataset.
func (a *App) ToolsSendSegmentation(projectID string, params, result json.RawMessage) (*project.Project, error) {
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	path, _ := a.toolsrv.Current()
	if path == "" {
		return nil, apperr.Msg("工具页还没有载入数据集。")
	}
	q, _, err := a.projectInput(p)
	if err != nil {
		return nil, err
	}
	if !sameDataFile(path, q) {
		return nil, apperr.Msg("工具页的数据集与这个项目的数据不是同一个文件。")
	}
	c, err := a.projectCoords(p)
	if err != nil {
		return nil, err
	}
	return a.applySegmentation(p.ID, c, params, result)
}

// sameDataFile: same path, or same size and (same name or same content). For
// an .imzML the .ibd sizes must match too.
func sameDataFile(a, b string) bool {
	if strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) {
		return true
	}
	fa, errA := os.Stat(a)
	fb, errB := os.Stat(b)
	if errA != nil || errB != nil || fa.Size() != fb.Size() {
		return false
	}
	ia, okA := ibdFor(a)
	ib, okB := ibdFor(b)
	if okA != okB {
		return false
	}
	if okA {
		sa, errA := os.Stat(ia)
		sb, errB := os.Stat(ib)
		if errA != nil || errB != nil || sa.Size() != sb.Size() {
			return false
		}
	}
	if strings.EqualFold(filepath.Base(a), filepath.Base(b)) {
		return true
	}
	ha, errA := fileHash(a)
	hb, errB := fileHash(b)
	return errA == nil && errB == nil && ha == hb
}

func fileHash(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return string(h.Sum(nil)), nil
}

// ---------------------------------------------------------------- R code

// regionsScript is the step-02 R code that produces the labels file the
// pipeline reads: the segmentation call (msi_tools.R) or the read of the
// imported labels, then the region edits.
func (a *App) regionsScript(p *project.Project) string {
	l := p.Labels
	var b strings.Builder
	b.WriteString("# ---- Regions ----\n")
	if l == nil {
		b.WriteString("# No regions yet: choose Segmentation or Import labels in step 02.\n")
		return b.String()
	}
	q := func(rel string) string { return strconv.Quote(filepath.ToSlash(a.projectFile(p.ID, rel))) }
	final := q(l.File)
	write := false
	switch l.Method {
	case project.MethodSegmentation:
		params, _ := json.Marshal(l.SegParams)
		path, extra, err := a.projectInput(p)
		code := ""
		if err == nil {
			code, err = toolsrv.CodeWith(filepath.Join(a.toolsDir(), "msi_tools.R"), path, extra, "segment", params)
		}
		if err != nil {
			fmt.Fprintf(&b, "# Regions come from a segmentation (%s); its R code is not available: %s\n", l.Source, apperr.MessageOf(err))
			fmt.Fprintf(&b, "labels <- read.delim(%s, stringsAsFactors = FALSE)  # x, y, region\n", q(l.File))
			break
		}
		b.WriteString("# Regions come from the Tools segmentation (tools/msidataset/msi_tools.R), run on\n")
		b.WriteString("# this project's data with the parameters below.\n\n")
		b.WriteString(strings.TrimRight(code, "\n"))
		b.WriteString(`

# One label per data pixel, in data order: the cluster of the pixel's grid cell
# (cell = (y - ymin) * width + (x - xmin)); a pixel without a class is "unassigned".
cls <- res$classes[ds$cell + 1L]
labels <- data.frame(x = ds$cell %% ds$width + ds$xmin, y = ds$cell %/% ds$width + ds$ymin,
                     region = ifelse(is.na(cls), "unassigned", paste0("cluster_", cls + 1L)))
`)
		write = true
	case project.MethodHE:
		b.WriteString(a.heRCode(p))
		write = true
	default:
		src := l.Source
		if src == "" {
			src = filepath.Base(l.File)
		}
		raw := l.Raw
		if raw == "" || len(l.Edits) == 0 {
			raw = l.File
		}
		fmt.Fprintf(&b, "# Regions come from imported labels (%s). The app matched their x, y to the data\n", src)
		b.WriteString("# pixels, labelled pixels without a row \"unassigned\" and wrote one row per data\n")
		b.WriteString("# pixel, in data order (columns x, y, region):\n")
		fmt.Fprintf(&b, "labels <- read.delim(%s, stringsAsFactors = FALSE)\n", q(raw))
		write = raw != l.File
	}
	if len(l.Edits) > 0 {
		b.WriteString("\n# Region edits, in order\n")
		for _, e := range l.Edits {
			to := strconv.Quote(e.To)
			if e.Op == "merge" {
				from := make([]string, len(e.From))
				for i, f := range e.From {
					from[i] = strconv.Quote(f)
				}
				fmt.Fprintf(&b, "labels$region[labels$region %%in%% c(%s)] <- %s\n", strings.Join(from, ", "), to)
			} else if len(e.From) == 1 {
				fmt.Fprintf(&b, "labels$region[labels$region == %s] <- %s\n", strconv.Quote(e.From[0]), to)
			}
		}
		write = true
	}
	b.WriteString("table(labels$region)\n")
	if write {
		fmt.Fprintf(&b, "write.table(labels, %s, sep = \"\\t\", quote = FALSE, row.names = FALSE)\n", final)
	}
	return b.String()
}
