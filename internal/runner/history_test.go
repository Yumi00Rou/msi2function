package runner

import (
	"os"
	"testing"
	"time"

	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/project"
)

func TestHistoryPruneRestore(t *testing.T) {
	l := paths.Layout{Root: t.TempDir()}
	_ = l.Ensure()
	s := project.NewStore(l)
	p, err := s.Create("h", "", 1)
	if err != nil {
		t.Fatal(err)
	}
	e := 0
	mk := func(id string, fc float64) {
		_ = os.MkdirAll(l.Run(p.ID, id), 0o755)
		ps := project.Params{S3: &project.S3Params{Log2FC: fc, FDR: 0.05, PAdjust: "BH", TilePixels: 20, RegionMinPixels: 30}}
		_ = fsutil.WriteJSON(l.Run(p.ID, id)+"/run.json", RunInfo{RunID: id, ProjectID: p.ID, StepID: "s3", Status: project.Done, Exit: &e, Params: &ps, Started: time.Now().Format(time.RFC3339)})
	}
	for i, fc := range []float64{0.1, 0.2, 0.3, 0.4} {
		mk("20261211-00000"+string(rune('1'+i))+"-s3", fc)
	}
	p, _ = s.Update(p.ID, func(q *project.Project) error {
		q.Params.S3 = &project.S3Params{Log2FC: 0.4, FDR: 0.05, PAdjust: "BH", TilePixels: 20, RegionMinPixels: 30}
		q.Steps["s3"] = &project.StepState{Status: project.Done, LastRun: "20261211-000004-s3"}
		q.Steps["s4"] = &project.StepState{Status: project.Done, LastRun: "x"}
		return nil
	})
	PruneRuns(l, p, "s3", 3)
	h, err := StepHistory(l, p, "s3")
	if err != nil || len(h) != 3 || !h[0].Current || h[0].RunID != "20261211-000004-s3" {
		t.Fatalf("history after prune: %+v %v", h, err)
	}
	if len(h[1].Changed) != 1 || h[1].Changed[0].Key != "s3.log2fc" {
		t.Fatalf("changed params: %+v", h[1].Changed)
	}
	q, err := RestoreRun(l, s, p.ID, "20261211-000002-s3")
	if err != nil {
		t.Fatal(err)
	}
	if q.Params.S3.Log2FC != 0.2 || q.Steps["s3"].LastRun != "20261211-000002-s3" || q.Steps["s3"].Status != project.Done || q.Steps["s4"].Status != project.Stale {
		t.Fatalf("restore: s3 %+v s4 %+v params %+v", q.Steps["s3"], q.Steps["s4"], q.Params.S3)
	}
}
