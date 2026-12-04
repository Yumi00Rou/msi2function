package runner

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"msi2function/internal/paths"
	"msi2function/internal/project"
)

func demoProject() *project.Project {
	p := project.New("liver-demo", "Liver demo", 4, time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC))
	p.Data = &project.Data{Format: "imzml", Files: []string{"data/样本 1.imzML", "data/样本 1.ibd"}, Bytes: 10}
	p.Labels = &project.Labels{File: "data/labels.tsv", Regions: []project.Region{{Name: "periportal", Pixels: 3}, {Name: "pericentral", Pixels: 3}}}
	p.Params.S2 = &project.S2Params{Reference: "periportal", Comparison: "pericentral"}
	return p
}

func asMap(t *testing.T, v any) map[string]any {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestBuildConfigImzML(t *testing.T) {
	root := t.TempDir()
	l := paths.Layout{Root: root}
	ref := filepath.Join(root, "reference", "2026.12", "msidataset-reference-2026.12")
	cfg, err := BuildConfig(demoProject(), "s3", ConfigInput{Layout: l, RefRoot: ref, ToolVersion: "msidataset 0.2.1.9000", RefVersion: "2026.12", GOOS: "darwin"})
	if err != nil {
		t.Fatal(err)
	}
	m := asMap(t, cfg)
	if m["step"] != "s3" || m["to"] != "detect_de_features" || m["cache_dir"] != l.Cache("liver-demo") {
		t.Errorf("header wrong: %v", m)
	}
	pl := m["pipeline"].(map[string]any)
	in := pl["input"].(map[string]any)
	if in["format"] != "imzml" || !strings.HasSuffix(in["path"].(string), "样本 1.imzML") || in["mz"] != nil {
		t.Errorf("input wrong: %v", in)
	}
	if _, ok := in["mz"]; !ok {
		t.Error("input.mz must be present (null)")
	}
	de := pl["de"].(map[string]any)
	regs := de["regions"].([]any)
	if regs[0] != "periportal" || regs[1] != "pericentral" {
		t.Errorf("de.regions = %v", regs)
	}
	ex, ok := de["exclude"].([]any)
	if !ok || len(ex) != 0 {
		t.Errorf("de.exclude must be [] when empty, got %#v", de["exclude"])
	}
	if pl["ion_mode"] != "negative" || pl["spectral"].(map[string]any)["workers"] != 4.0 {
		t.Errorf("ion/workers wrong: %v", pl)
	}
	if _, ok := pl["evidence"].(map[string]any)["hmdb_pathways"]; !ok {
		t.Errorf("evidence missing: %v", pl)
	}
	if _, ok := pl["pathways"]; ok {
		t.Error("old key pathways must not be written")
	}
	if _, ok := pl["data"]; ok {
		t.Error("old key data must not be written")
	}
	if pl["resources"] != nil {
		t.Error("resources must be null in negative mode")
	}
	v := m["versions"].(map[string]any)
	if v["tool"] != "msidataset 0.2.1.9000" || v["reference"] != "2026.12" {
		t.Errorf("versions = %v", v)
	}

	// Same pipeline block for every step (checkpoint hash stability).
	cfg1, _ := BuildConfig(demoProject(), "s1", ConfigInput{Layout: l, RefRoot: ref, GOOS: "darwin"})
	a, _ := json.Marshal(cfg.Pipeline)
	b, _ := json.Marshal(cfg1.Pipeline)
	if string(a) != string(b) {
		t.Errorf("pipeline differs between s1 and s3:\n%s\n%s", a, b)
	}
}

func TestBuildConfigExcludeAndWindows(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	p := demoProject()
	p.Params.S2.Exclude = []string{"VESSEL"}
	cfg, err := BuildConfig(p, "s3", ConfigInput{Layout: l, GOOS: "windows"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Pipeline.DE.Exclude[0] != "VESSEL" || cfg.Pipeline.Spectral.Workers != 1 {
		t.Errorf("got %+v", cfg.Pipeline)
	}
	if cfg.Pipeline.VectorLibrary != nil || cfg.Pipeline.Evidence != nil {
		t.Error("no reference installed: vector_library/evidence must be null")
	}
}

func TestBuildConfigNeedsReference(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	if _, err := BuildConfig(demoProject(), "s4", ConfigInput{Layout: l}); err == nil {
		t.Fatal("s4 without reference must fail")
	}
}

func TestBuildConfigPositive(t *testing.T) {
	root := t.TempDir()
	l := paths.Layout{Root: root}
	ref := filepath.Join(root, "ref")
	p := demoProject()
	p.Params.S4.IonMode = "positive"
	if _, err := BuildConfig(p, "s4", ConfigInput{Layout: l, RefRoot: ref}); err == nil {
		t.Fatal("positive without positive/resources.yaml must fail at s4")
	}
	os.MkdirAll(filepath.Join(ref, "positive"), 0o755)
	os.WriteFile(filepath.Join(ref, "positive", "resources.yaml"), []byte("{}"), 0o644)
	cfg, err := BuildConfig(p, "s4", ConfigInput{Layout: l, RefRoot: ref})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Pipeline.Resources == nil || !strings.HasSuffix(*cfg.Pipeline.Resources, "resources.yaml") || cfg.Pipeline.IonMode != "positive" {
		t.Errorf("got %+v", cfg.Pipeline)
	}
}

func TestBuildConfigCSV(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	p := demoProject()
	p.Data = &project.Data{Format: "csv", Files: []string{"data/pixels.csv"}}
	if _, err := BuildConfig(p, "s1", ConfigInput{Layout: l}); err == nil {
		t.Fatal("CSV without mz must fail")
	}
	p.Data.MzFile = "data/mz.txt"
	cfg, err := BuildConfig(p, "s1", ConfigInput{Layout: l})
	if err != nil {
		t.Fatal(err)
	}
	if s, ok := cfg.Pipeline.Input.Mz.(string); !ok || !filepath.IsAbs(s) {
		t.Errorf("mz = %#v, want absolute path", cfg.Pipeline.Input.Mz)
	}
	p.Data.Mz = []float64{100.5, 200.25}
	cfg, _ = BuildConfig(p, "s1", ConfigInput{Layout: l})
	b, _ := json.Marshal(cfg.Pipeline.Input)
	if !strings.Contains(string(b), `"mz":[100.5,200.25]`) {
		t.Errorf("input = %s", b)
	}
}
