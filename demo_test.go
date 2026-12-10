package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"msi2function/internal/paths"
	"msi2function/internal/project"
	"msi2function/internal/settings"
)

func TestCheckCSVPair(t *testing.T) {
	dir := t.TempDir()
	px := filepath.Join(dir, "pixels.csv")
	_ = os.WriteFile(px, []byte("1,1,10,1,2,3\n2,1,11,4,5,6\n"), 0o644)
	ok := filepath.Join(dir, "mz.tsv")
	_ = os.WriteFile(ok, []byte("mz\n100.1\n200.2\n300.3\n"), 0o644)
	if err := checkCSVPair(px, ok); err != nil {
		t.Fatalf("matching pair refused: %v", err)
	}
	plain := filepath.Join(dir, "mz.txt")
	_ = os.WriteFile(plain, []byte("100.1\r\n200.2\r\n300.3\r\n"), 0o644)
	if err := checkCSVPair(px, plain); err != nil {
		t.Fatalf("headerless list refused: %v", err)
	}
	// The mistake behind "Dimensions or feature IDs are invalid": labels.tsv chosen as the m/z list.
	labels := filepath.Join(dir, "labels.tsv")
	_ = os.WriteFile(labels, []byte("x\ty\tregion\n1\t1\tcortex\n2\t1\tmedulla\n"), 0o644)
	err := checkCSVPair(px, labels)
	if err == nil || !strings.Contains(err.Error(), "3") {
		t.Fatalf("labels.tsv accepted as m/z list: %v", err)
	}
	short := filepath.Join(dir, "short.tsv")
	_ = os.WriteFile(short, []byte("mz\n100.1\n200.2\n"), 0o644)
	if checkCSVPair(px, short) == nil {
		t.Fatal("2 m/z for 3 columns accepted")
	}
}

// expected/<demo>/summary.json (written by tools/demo/scripts/run_demo_pipeline.py).
type demoSummary struct {
	Steps map[string]struct {
		Counts       map[string]float64            `json:"counts"`
		PlantedFound *struct{ Found, Planted int } `json:"planted_found"`
	} `json:"steps"`
}

// demoSets: the workflow demos and the ion mode the user picks for them.
var demoSets = map[string]struct{ name, ionMode string }{
	"neg": {"kidney_neg", "negative"},
	"pos": {"kidney_pos", "positive"},
}

// TestDemoSmoke sets up an empty project the way a user tests by hand (add the
// .imzML, import labels.tsv, cortex vs medulla without VESSEL, ion mode), runs steps 01-06 through the real runner and compares each step's manifest
// with tools/demo/expected/<demo>/summary.json.
//
//	DEMO_SMOKE=neg (or pos) plus the dev-build variables MSI2FUNCTION_RSCRIPT,
//	MSI2FUNCTION_R_LIBS, MSI2FUNCTION_RUN_STAGE and MSI2FUNCTION_REF_ROOT (a real reference pack).
func TestDemoSmoke(t *testing.T) {
	kind := os.Getenv("DEMO_SMOKE")
	if kind == "" || os.Getenv("MSI2FUNCTION_RSCRIPT") == "" {
		t.Skip("set DEMO_SMOKE=neg|pos and the MSI2FUNCTION_* dev variables")
	}
	set := demoSets[kind]
	root := t.TempDir()
	a := &App{imports: map[string]context.CancelFunc{}}
	a.settings = settings.Defaults()
	a.configure(root)
	p, err := a.CreateProject("Demo smoke "+kind, "")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(demoRoot(), "workflow", set.name)
	if _, err := a.importData(p.ID, filepath.Join(dir, set.name+".imzML"), ""); err != nil {
		t.Fatal(err)
	}
	if p, err = a.store.Get(p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.importLabels(p, filepath.Join(dir, "labels.tsv")); err != nil {
		t.Fatal(err)
	}
	s2, _ := json.Marshal(map[string]any{"reference": "cortex", "comparison": "medulla", "exclude": []string{"VESSEL"}})
	s4, _ := json.Marshal(map[string]any{"ionMode": set.ionMode, "workers": a.currentSettings().Workers})
	p, err = a.store.Update(p.ID, func(q *project.Project) error {
		if _, err := project.ApplyParams(q, "s2", s2); err != nil {
			return err
		}
		_, err := project.ApplyParams(q, "s4", s4)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.Data == nil || p.Labels == nil || p.Params.S2.Reference != "cortex" || p.Params.S4.IonMode != set.ionMode {
		t.Fatalf("demo project not prefilled: %+v", p)
	}
	if _, err := a.RunSteps(p.ID, []string{"s1", "s2", "s3", "s4", "s5", "s6"}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	for a.runner.Current() != nil {
		if time.Since(start) > 20*time.Minute {
			t.Fatal("pipeline did not finish in 20 minutes")
		}
		time.Sleep(2 * time.Second)
	}
	t.Logf("steps 01-06 took %v", time.Since(start).Round(time.Second))

	var want demoSummary
	b, err := os.ReadFile(filepath.Join(paths.BundledToolsDir(), "demo", "expected", set.name, "summary.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	q, err := a.store.Get(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	// exact: region and differential counts; within 10 % (or 3): matching and scoring; within 1: clustering.
	tol := map[string]func(got, exp float64) bool{
		"regions":     func(g, e float64) bool { return g == e },
		"de_features": func(g, e float64) bool { return g == e },
		"selected_k":  func(g, e float64) bool { return math.Abs(g-e) <= 1 },
		"modules":     func(g, e float64) bool { return math.Abs(g-e) <= 1 },
	}
	for _, step := range []string{"s1", "s2", "s3", "s4", "s5", "s6"} {
		st := q.Steps[step]
		if st == nil || st.Status != project.Done {
			t.Fatalf("%s did not finish: %+v", step, st)
		}
		var m struct {
			Counts map[string]float64 `json:"counts"`
		}
		mb, err := os.ReadFile(filepath.Join(a.layout.Run(p.ID, st.LastRun), "outputs", "manifest.json"))
		if err != nil {
			t.Fatal(err)
		}
		_ = json.Unmarshal(mb, &m)
		for k, e := range want.Steps[step].Counts {
			g, ok := m.Counts[k]
			check := tol[k]
			if check == nil {
				check = func(g, e float64) bool { return math.Abs(g-e) <= math.Max(3, 0.1*e) }
			}
			if !ok || !check(g, e) {
				t.Errorf("%s %s = %v, expected %v", step, k, g, e)
			}
		}
		if step == "s5" && want.Steps[step].PlantedFound != nil {
			found, planted := plantedFound(t, filepath.Join(demoRoot(), "workflow", set.name, "compounds.tsv"),
				filepath.Join(a.layout.Run(p.ID, st.LastRun), "outputs", "mfc_candidates.tsv"))
			if found < want.Steps[step].PlantedFound.Found-2 {
				t.Errorf("planted compounds among candidates: %d of %d, expected about %d", found, planted, want.Steps[step].PlantedFound.Found)
			}
		}
	}
}

func plantedFound(t *testing.T, compounds, candidates string) (int, int) {
	read := func(p string) []map[string]string {
		f, err := os.Open(p)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		r := csv.NewReader(f)
		r.Comma = '\t'
		r.LazyQuotes = true
		r.FieldsPerRecord = -1
		rows, err := r.ReadAll()
		if err != nil || len(rows) == 0 {
			t.Fatalf("read %s: %v", p, err)
		}
		var out []map[string]string
		for _, row := range rows[1:] {
			m := map[string]string{}
			for i, h := range rows[0] {
				if i < len(row) {
					m[h] = row[i]
				}
			}
			out = append(out, m)
		}
		return out
	}
	have := map[string]bool{}
	for _, r := range read(candidates) {
		have[r["HMDB_ID"]] = true
	}
	found, planted := 0, 0
	for _, r := range read(compounds) {
		if r["HMDB_ID"] == "" {
			continue
		}
		planted++
		if have[r["HMDB_ID"]] {
			found++
		}
	}
	return found, planted
}
