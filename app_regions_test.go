package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"msi2function/internal/project"
	"msi2function/internal/regions"
	"msi2function/internal/settings"
)

// regionsApp is an App on a temporary data root with one project holding the
// Tools demo imzML (57 × 41 grid, 1,775 pixels, xmin = ymin = 3).
func regionsApp(t *testing.T) (*App, *project.Project) {
	t.Helper()
	a := &App{imports: map[string]context.CancelFunc{}}
	a.settings = settings.Defaults()
	a.configure(t.TempDir())
	t.Cleanup(a.toolsrv.Close)
	src := filepath.Join(a.demoDir(), "demo_data_tools", "kidney_tools.imzML")
	if _, err := os.Stat(src); err != nil {
		t.Skip("demo data not present:", err)
	}
	p, err := a.CreateProject("Regions", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.importData(p.ID, src, ""); err != nil {
		t.Fatal(err)
	}
	if p, err = a.store.Get(p.ID); err != nil {
		t.Fatal(err)
	}
	return a, p
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRegionsImportEditAndScript(t *testing.T) {
	a, p := regionsApp(t)
	info, err := a.RegionsInfo(p.ID)
	if err != nil || info.Grid == nil || info.Grid.Width != 57 || info.Grid.Height != 41 || info.Grid.Pixels != 1775 {
		t.Fatalf("grid %+v %v %s", info.Grid, err, info.GridError)
	}
	c, _ := a.projectCoords(p)

	// Label table: left half "left", right half "right", one row per data pixel except 10.
	var b strings.Builder
	b.WriteString("x,y,label\n")
	for i := range c.X {
		if i < 10 {
			continue
		}
		name := "left"
		if c.X[i] >= 3+28 {
			name = "right"
		}
		fmt.Fprintf(&b, "%d,%d,%s\n", c.X[i], c.Y[i], name)
	}
	tab := filepath.Join(t.TempDir(), "halves.csv")
	_ = os.WriteFile(tab, []byte(b.String()), 0o644)
	q, err := a.importLabels(p, tab)
	if err != nil {
		t.Fatal(err)
	}
	l := q.Labels
	if l.File != regions.LabelsFinal || l.Method != project.MethodImport || l.Unassigned != 10 || l.Total != 1775 || len(l.Regions) != 2 || l.Regions[0].Color == "" {
		t.Fatalf("labels %+v", l)
	}
	if q.Params.S2.Method != project.MethodImport || q.Params.S2.Reference == "" || q.Params.S2.Comparison == "" {
		t.Fatalf("s2 %+v", q.Params.S2)
	}
	final := readFile(t, filepath.Join(q.Dir, "regions", "labels.tsv"))
	if strings.Count(final, "\n") != 1776 || strings.Count(final, "\tunassigned\n") != 10 {
		t.Errorf("labels.tsv: %d lines, %d unassigned", strings.Count(final, "\n"), strings.Count(final, "\tunassigned\n"))
	}
	// The config excludes the unassigned pixels.
	cfg, _, err := a.scriptConfig(q, "s3")
	if err != nil || cfg.Pipeline.DE == nil || !strings.Contains(strings.Join(cfg.Pipeline.DE.Exclude, ","), "unassigned") {
		t.Errorf("de = %+v (%v)", cfg.Pipeline.DE, err)
	}

	// Rename, then merge: s2 follows the names.
	ref := q.Params.S2.Reference
	q, err = a.SetRegionEdits(p.ID, []project.RegionEdit{{Op: "rename", From: []string{ref}, To: "cortex"}})
	if err != nil {
		t.Fatal(err)
	}
	if q.Params.S2.Reference != "cortex" || !strings.Contains(readFile(t, filepath.Join(q.Dir, "regions", "labels.tsv")), "\tcortex\n") {
		t.Errorf("after rename: s2 %+v", q.Params.S2)
	}
	edits := []project.RegionEdit{
		{Op: "rename", From: []string{ref}, To: "cortex"},
		{Op: "merge", From: []string{"cortex", other(ref)}, To: "all"},
	}
	q, err = a.SetRegionEdits(p.ID, edits)
	if err != nil {
		t.Fatal(err)
	}
	if len(q.Labels.Regions) != 1 || q.Labels.Regions[0].Pixels != 1765 || q.Params.S2.Reference != "all" || q.Params.S2.Comparison != "" {
		t.Errorf("after merge: %+v %+v", q.Labels.Regions, q.Params.S2)
	}
	tsv := readFile(t, filepath.Join(q.Dir, "regions", "regions.tsv"))
	if !strings.HasPrefix(tsv, "label_id\tname\tcolor\tpixel_count\n") || !strings.Contains(tsv, "\tall\t") {
		t.Errorf("regions.tsv:\n%s", tsv)
	}
	if raw := readFile(t, filepath.Join(q.Dir, "regions", "labels_raw.tsv")); strings.Contains(raw, "\tall\n") {
		t.Error("labels_raw.tsv changed")
	}
	sc, err := a.StepScript(p.ID, "s2")
	if err != nil || !strings.Contains(sc.Code, "labels_raw.tsv") || !strings.Contains(sc.Code, `%in% c("cortex", "`) || !strings.Contains(sc.Code, "write.table(labels,") {
		t.Errorf("script:\n%s (%v)", sc.Code, err)
	}
	// Undo the merge: "all" splits again, so the reference has to be picked again.
	q, err = a.SetRegionEdits(p.ID, edits[:1])
	if err != nil || len(q.Labels.Regions) != 2 || q.Params.S2.Reference != "" {
		t.Errorf("undo merge: %+v %+v %v", q.Labels.Regions, q.Params.S2, err)
	}
	// Undo the rename: names map one to one, so the reference follows.
	q, _ = a.store.Update(p.ID, func(q *project.Project) error {
		q.Params.S2.Reference, q.Params.S2.Comparison = "cortex", other(ref)
		return nil
	})
	q, err = a.SetRegionEdits(p.ID, nil)
	if err != nil || q.Params.S2.Reference != ref || q.Params.S2.Comparison != other(ref) {
		t.Errorf("undo rename: %+v %v", q.Params.S2, err)
	}

	// Label image with the wrong size.
	img := image.NewGray(image.Rect(0, 0, 50, 41))
	pngPath := filepath.Join(t.TempDir(), "labels.png")
	f, _ := os.Create(pngPath)
	_ = png.Encode(f, img)
	f.Close()
	if _, err := a.importLabels(q, pngPath); err == nil || !strings.Contains(err.Error(), "标签图 50×41，数据 57×41") {
		t.Errorf("size mismatch: %v", err)
	}
}

func other(name string) string {
	if name == "left" {
		return "right"
	}
	return "left"
}

func TestApplySegmentationResult(t *testing.T) {
	a, p := regionsApp(t)
	c, _ := a.projectCoords(p)
	classes := make([]*int, c.Width*c.Height)
	for i := range c.X {
		v := 0
		if c.Y[i] > 20 {
			v = 1
		}
		classes[c.Cell(i)] = &v
	}
	res, _ := json.Marshal(map[string]any{"width": c.Width, "height": c.Height, "k": 2, "method": "kmeans", "classes": classes})
	q, err := a.applySegmentation(p.ID, c, json.RawMessage(`{"method":"kmeans","k":2,"seed":1,"r":1,"s":3}`), res)
	if err != nil {
		t.Fatal(err)
	}
	if q.Labels.Method != project.MethodSegmentation || len(q.Labels.Regions) != 2 || q.Labels.Regions[0].Name != "cluster_1" || q.Labels.Unassigned != 0 {
		t.Fatalf("labels %+v", q.Labels)
	}
	info, _ := a.RegionsInfo(p.ID)
	if string(info.Segmentation) == "null" {
		t.Error("segmentation.json not returned")
	}
	sc, err := a.StepScript(p.ID, "s2")
	if err != nil || !strings.Contains(sc.Code, "mt_segment(ds, method = \"kmeans\", k = 2L") || !strings.Contains(sc.Code, "paste0(\"cluster_\", cls + 1L)") {
		t.Errorf("script:\n%s (%v)", sc.Code, err)
	}
}

// TestSegmentProjectR runs the real Tools segmentation on the project data,
// then the step-02 R code, and checks both give the same labels. It needs the
// dev-mode R (MSI2FUNCTION_RSCRIPT, MSI2FUNCTION_R_LIBS).
func TestSegmentProjectR(t *testing.T) {
	rscript := os.Getenv("MSI2FUNCTION_RSCRIPT")
	if rscript == "" {
		t.Skip("set MSI2FUNCTION_RSCRIPT and MSI2FUNCTION_R_LIBS")
	}
	a, p := regionsApp(t)
	q, err := a.SegmentProject(p.ID, json.RawMessage(`{"method":"kmeans","k":3,"seed":1,"r":1,"s":3}`))
	if err != nil {
		t.Fatalf("%v\n%s", err, strings.Join(a.toolsrv.Log(), "\n"))
	}
	if len(q.Labels.Regions) != 3 || q.Labels.Total != 1775 {
		t.Fatalf("labels %+v", q.Labels)
	}
	if path, _ := a.toolsrv.Current(); !sameDataFile(path, filepath.Join(q.Dir, "data", "kidney_tools.imzML")) {
		t.Errorf("worker dataset %s", path)
	}
	labelsPath := filepath.Join(q.Dir, "regions", "labels.tsv")
	want := readFile(t, labelsPath)
	_ = os.Remove(labelsPath)
	sc, err := a.StepScript(p.ID, "s2")
	if err != nil {
		t.Fatal(err)
	}
	code := sc.Code[:strings.Index(sc.Code, "# ---- Pipeline ----")]
	script := filepath.Join(t.TempDir(), "step2.R")
	_ = os.WriteFile(script, []byte(code), 0o644)
	cmd := exec.Command(rscript, script)
	cmd.Env = append(os.Environ(), "R_LIBS="+os.Getenv("MSI2FUNCTION_R_LIBS"))
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("step 02 R code failed: %v\n%s", err, out)
	}
	// R on Windows writes CRLF line ends.
	if got := strings.ReplaceAll(readFile(t, labelsPath), "\r\n", "\n"); got != want {
		t.Errorf("R code labels differ from the app's (%d vs %d bytes)", len(got), len(want))
	}
	// The Tools page holds the same file: the project matches and the result can be sent.
	refs, _ := a.ToolsMatchingProjects()
	if len(refs) != 1 || refs[0].ID != p.ID {
		t.Errorf("matching projects %+v", refs)
	}
}
