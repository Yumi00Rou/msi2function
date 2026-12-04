package runner

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"msi2function/internal/events"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/project"
)

// TestHelperProcess stands in for `micromamba run … Rscript run_stage.R`.
// It is only active when GO_WANT_HELPER_PROCESS=1.
func TestHelperProcess(t *testing.T) {
	if os.Getenv("GO_WANT_HELPER_PROCESS") != "1" {
		return
	}
	args := os.Args
	for len(args) > 0 && args[0] != "--" {
		args = args[1:]
	}
	var cfg Config
	if len(args) < 3 || fsutil.ReadJSON(args[1], &cfg) != nil {
		fmt.Fprintln(os.Stderr, "ERROR: helper could not read config")
		os.Exit(1)
	}
	outDir := args[2]
	mode := os.Getenv("HELPER_MODE")
	def, _ := project.Def(cfg.Step)
	fmt.Println("R version 4.3.3 (fake)")
	for i, st := range def.Stages {
		fmt.Printf("##PROGRESS %.3f start %s\n", float64(i)/float64(len(def.Stages)), st)
		fmt.Printf("##PROGRESS %.3f done %s\n", float64(i+1)/float64(len(def.Stages)), st)
	}
	switch {
	case mode == "sleep":
		fmt.Println("matching spectra…")
		time.Sleep(60 * time.Second)
		os.Exit(0)
	case mode == "fail" && cfg.Step == "s3":
		fmt.Fprintln(os.Stderr, "Error in .paired_tiles(): no tiles")
		fmt.Fprintln(os.Stderr, "ERROR: No valid paired tiles: the selected regions are too small or too scattered.")
		os.Exit(1)
	case mode == "insufficient" && cfg.Step == "s3":
		os.WriteFile(filepath.Join(outDir, "manifest.json"),
			[]byte(`{"step":"s3","status":"UNRESOLVED_REGIONS","files":[],"details":{"missing_regions":["x"]}}`), 0o644)
		fmt.Fprintln(os.Stderr, "stage status UNRESOLVED_REGIONS")
		os.Exit(3)
	}
	os.WriteFile(filepath.Join(outDir, "manifest.json"), []byte(`{"step":"`+cfg.Step+`","status":null,"files":[]}`), 0o644)
	os.Exit(0)
}

func helperCommand(mode string) CommandFunc {
	return func(env EnvInfo, configPath, outDir string) (string, []string, []string) {
		return os.Args[0], []string{"-test.run=^TestHelperProcess$", "--", configPath, outDir},
			[]string{"GO_WANT_HELPER_PROCESS=1", "HELPER_MODE=" + mode}
	}
}

func setup(t *testing.T, mode string) (*Runner, *events.Recorder, string) {
	t.Helper()
	l := paths.Layout{Root: t.TempDir()}
	store := project.NewStore(l)
	p, err := store.Create("肝脏 demo 项目", "", 4)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Update(p.ID, func(q *project.Project) error {
		q.Data = &project.Data{Format: "imzml", Files: []string{"data/s.imzML", "data/s.ibd"}}
		q.Labels = &project.Labels{File: "data/labels.tsv", Regions: []project.Region{{Name: "a", Pixels: 1}, {Name: "b", Pixels: 1}}}
		q.Params.S2 = &project.S2Params{Reference: "a", Comparison: "b", Exclude: []string{}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	rec := &events.Recorder{}
	r := New(l, store, rec, func() EnvInfo { return EnvInfo{MsiInstalled: true, ToolVersion: "msidataset test"} })
	r.Command = helperCommand(mode)
	return r, rec, p.ID
}

func doneEvents(rec *events.Recorder) []events.RunDonePayload {
	var out []events.RunDonePayload
	for _, e := range rec.Named(events.RunDone) {
		out = append(out, e.(events.RunDonePayload))
	}
	return out
}

func TestFakeRunInsufficient(t *testing.T) {
	r, rec, pid := setup(t, "insufficient")
	jobID, err := r.RunSteps(pid, []string{"s3"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.RunSteps(pid, []string{"s1"}); err == nil {
		t.Error("second job must be refused while one runs")
	}
	r.Wait(jobID)

	done := doneEvents(rec)
	if len(done) != 3 {
		t.Fatalf("run:done events = %+v, want 3 (s1, s2 auto-queued, s3)", done)
	}
	if done[0].StepID != "s1" || done[0].Status != "done" || done[2].StepID != "s3" || done[2].Status != "insufficient" || done[2].Exit != 3 {
		t.Errorf("run:done = %+v", done)
	}
	if done[2].StageStatus != "UNRESOLVED_REGIONS" {
		t.Errorf("stageStatus = %q", done[2].StageStatus)
	}
	if p, _ := r.Store.Get(pid); p.Steps["s3"].Note != "UNRESOLVED_REGIONS: missing_regions=x" {
		t.Errorf("note = %q", p.Steps["s3"].Note)
	}
	if len(rec.Named(events.RunProgress)) == 0 {
		t.Error("no run:progress events")
	}
	for _, l := range rec.Named(events.RunLog) {
		if strings.HasPrefix(l.(events.RunLogPayload).Line, "##PROGRESS") {
			t.Error("progress line leaked into run:log")
		}
	}
	p, _ := r.Store.Get(pid)
	if st := p.Steps["s3"]; st.Status != "insufficient" || st.Exit == nil || *st.Exit != 3 || !strings.HasSuffix(st.LastRun, "-s3") {
		t.Errorf("project s3 = %+v", st)
	}
	runs, _ := ListRuns(r.Layout, pid)
	if len(runs) != 3 || runs[0].StepID != "s3" {
		t.Fatalf("runs = %+v", runs)
	}
	log, _ := GetRunLog(r.Layout, runs[0].RunID)
	if !strings.Contains(log, "stage status UNRESOLVED_REGIONS") || strings.Contains(log, "##PROGRESS") {
		t.Errorf("run.log = %q", log)
	}
	var cfg map[string]any
	b, _ := os.ReadFile(filepath.Join(r.Layout.Run(pid, runs[0].RunID), "config.json"))
	json.Unmarshal(b, &cfg)
	if cfg["to"] != "detect_de_features" {
		t.Errorf("config.json = %s", b)
	}
	if r.Busy() {
		t.Error("runner still busy")
	}
}

func TestFakeRunFailedUsesErrorLine(t *testing.T) {
	r, rec, pid := setup(t, "fail")
	jobID, err := r.RunSteps(pid, []string{"s1", "s2", "s3", "s4"})
	if err == nil {
		r.Wait(jobID)
		t.Fatal("s4 without reference must be refused")
	}
	jobID, err = r.RunSteps(pid, []string{"s3"})
	if err != nil {
		t.Fatal(err)
	}
	r.Wait(jobID)
	done := doneEvents(rec)
	last := done[len(done)-1]
	if last.Status != "failed" || last.Exit != 1 || !strings.HasPrefix(last.Error, "No valid paired tiles") {
		t.Errorf("run:done = %+v", last)
	}
	p, _ := r.Store.Get(pid)
	if !strings.HasPrefix(p.Steps["s3"].Error, "No valid paired tiles") {
		t.Errorf("project s3 = %+v", p.Steps["s3"])
	}
}

func TestFakeRunStop(t *testing.T) {
	r, rec, pid := setup(t, "sleep")
	jobID, err := r.RunSteps(pid, []string{"s1"})
	if err != nil {
		t.Fatal(err)
	}
	// wait until the child has printed something
	deadline := time.Now().Add(20 * time.Second)
	for len(rec.Named(events.RunLog)) < 2 && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	start := time.Now()
	if err := r.StopRun(jobID); err != nil {
		t.Fatal(err)
	}
	r.Wait(jobID)
	if time.Since(start) > 15*time.Second {
		t.Errorf("stop took %s", time.Since(start))
	}
	done := doneEvents(rec)
	if len(done) != 1 || done[0].Status != "stopped" {
		t.Fatalf("run:done = %+v", done)
	}
	p, _ := r.Store.Get(pid)
	if p.Steps["s1"].Status != "stopped" {
		t.Errorf("s1 = %+v", p.Steps["s1"])
	}
}

func TestPlanExpandsUpstream(t *testing.T) {
	p := project.New("x", "x", 4, time.Now())
	steps, _ := Plan(p, []string{"s3"})
	if strings.Join(steps, ",") != "s1,s2,s3" {
		t.Errorf("plan = %v", steps)
	}
	zero := 0
	p.Steps["s1"] = &project.StepState{Status: "done", Exit: &zero}
	p.Steps["s2"] = &project.StepState{Status: "done", Exit: &zero}
	steps, _ = Plan(p, []string{"s3", "s1"})
	if strings.Join(steps, ",") != "s1,s3" {
		t.Errorf("plan = %v", steps)
	}
	if _, err := Plan(p, []string{"s9"}); err == nil {
		t.Error("unknown step must fail")
	}
}

func TestGetResultTableAndTraversal(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	out := filepath.Join(l.Run("p1", "20261203-101500-s3"), "outputs")
	os.MkdirAll(filepath.Join(out, "evidence"), 0o755)
	os.WriteFile(filepath.Join(out, "evidence", "M1.json"), []byte(`{"module":"M1","n":3}`), 0o644)
	os.MkdirAll(out, 0o755)
	os.WriteFile(filepath.Join(out, "de_features.tsv"), []byte("feature\tmz\tlog2fc\nf1\t100.1\t1.5\nf2\t200.2\t-0.3\n"), 0o644)
	res, err := GetResult(l, "20261203-101500-s3", "de_features.tsv")
	if err != nil {
		t.Fatal(err)
	}
	if res.Kind != "table" || res.Total == nil || *res.Total != 2 || res.Columns[2] != "log2fc" || res.Rows[1][0] != "f2" {
		t.Errorf("result = %+v", res)
	}
	js, err := GetResult(l, "20261203-101500-s3", "evidence/M1.json")
	if err != nil || js.Kind != "json" || js.Data.(map[string]any)["module"] != "M1" {
		t.Errorf("json result = %+v %v", js, err)
	}
	if _, err := GetResult(l, "20261203-101500-s3", "../config.json"); err == nil {
		t.Error("path traversal must be rejected")
	}
	if _, err := GetResult(l, "20990101-000000-s1", "x.tsv"); err == nil {
		t.Error("unknown run must fail")
	}
}

func TestManifestNote(t *testing.T) {
	m := Manifest{Status: "", Counts: map[string]any{"de_features": 0.0}}
	if m.Note() != "de_features: 0" {
		t.Errorf("note = %q", m.Note())
	}
	m = Manifest{Status: "INSUFFICIENT_FEATURES"}
	if m.Note() != "INSUFFICIENT_FEATURES" {
		t.Errorf("note = %q", m.Note())
	}
	m = Manifest{Status: "ERROR", Error: "boom"}
	if m.Note() != "" {
		t.Errorf("note = %q", m.Note())
	}
}
