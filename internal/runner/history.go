package runner

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/project"
)

// Run history (spec v4 §4.2). Every run of a step already keeps its own folder
// runs/<run-id>/ with config.json, outputs/, run.log and run.json (which holds
// the parameter snapshot), so the history is those folders: after each run the
// oldest ones beyond KeepRuns per step are deleted. The run that a step currently
// shows is never deleted.

// DefaultKeepRuns is how many runs per step are kept (settings.json historyKeep).
const DefaultKeepRuns = 3

// HistoryEntry is one run of a step, newest first.
type HistoryEntry struct {
	RunID       string        `json:"runId"`
	Started     string        `json:"started"`
	Status      string        `json:"status"`
	DurationSec *float64      `json:"durationSec"`
	Current     bool          `json:"current"` // the run the step shows now
	Changed     []ParamChange `json:"changed"` // this run's parameters vs the current ones
}

// ParamChange is one parameter that differs ("s3.log2fc": 0.5 -> 0.25).
type ParamChange struct {
	Key  string `json:"key"`
	Then any    `json:"then"`
	Now  any    `json:"now"`
}

// stepParams returns the parameters that belong to a step, as a flat map.
func stepParams(ps *project.Params, stepID string) map[string]any {
	if ps == nil {
		return map[string]any{}
	}
	var v any
	switch stepID {
	case "s2":
		v = ps.S2
	case "s3":
		if ps.S3 != nil {
			v = ps.S3
		} else {
			v = project.DefaultS3
		}
	case "s4":
		v = ps.S4
	case "s5":
		if ps.S5 != nil {
			v = ps.S5
		} else {
			v = project.DefaultS5
		}
	case "s6":
		if ps.S6 != nil {
			v = ps.S6
		} else {
			v = project.DefaultS6
		}
	}
	out := map[string]any{}
	if rv := reflect.ValueOf(v); v == nil || (rv.Kind() == reflect.Pointer && rv.IsNil()) {
		return out
	}
	b, _ := json.Marshal(v)
	_ = json.Unmarshal(b, &out)
	if stepID == "s4" {
		delete(out, "workers") // does not change results
	}
	return out
}

func diffParams(then, now map[string]any, stepID string) []ParamChange {
	keys := map[string]bool{}
	for k := range then {
		keys[k] = true
	}
	for k := range now {
		keys[k] = true
	}
	out := []ParamChange{} // never null in JSON
	for k := range keys {
		if !reflect.DeepEqual(then[k], now[k]) {
			out = append(out, ParamChange{Key: stepID + "." + k, Then: then[k], Now: now[k]})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

// StepHistory lists the kept runs of one step, newest first.
func StepHistory(l paths.Layout, p *project.Project, stepID string) ([]HistoryEntry, error) {
	runs, err := ListRuns(l, p.ID)
	if err != nil {
		return nil, err
	}
	cur := ""
	if st := p.Steps[stepID]; st != nil {
		cur = st.LastRun
	}
	now := stepParams(&p.Params, stepID)
	out := []HistoryEntry{}
	for _, r := range runs {
		if r.StepID != stepID || r.Status == project.Running {
			continue
		}
		out = append(out, HistoryEntry{RunID: r.RunID, Started: r.Started, Status: r.Status, DurationSec: r.DurationSec,
			Current: r.RunID == cur, Changed: diffParams(stepParams(r.Params, stepID), now, stepID)})
	}
	return out, nil
}

// PruneRuns deletes the oldest finished runs of stepID beyond keep (never the
// run a step currently points at).
func PruneRuns(l paths.Layout, p *project.Project, stepID string, keep int) {
	if keep < 1 {
		keep = DefaultKeepRuns
	}
	runs, err := ListRuns(l, p.ID)
	if err != nil {
		return
	}
	protect := map[string]bool{}
	for _, st := range p.Steps {
		if st != nil && st.LastRun != "" {
			protect[st.LastRun] = true
		}
	}
	n := 0
	for _, r := range runs { // newest first
		if r.StepID != stepID || r.Status == project.Running {
			continue
		}
		n++
		if n > keep && !protect[r.RunID] {
			_ = os.RemoveAll(l.Run(p.ID, r.RunID))
		}
	}
}

// RestoreRun makes a kept run the current result of its step again: the step's
// parameters go back to the run's, the step shows that run, and every later
// step becomes stale (Outdated). If the run was made with other upstream
// parameters than the current ones, the restored step is stale as well.
func RestoreRun(l paths.Layout, s *project.Store, projectID, runID string) (*project.Project, error) {
	var info RunInfo
	if err := fsutil.ReadJSON(filepath.Join(l.Run(projectID, runID), "run.json"), &info); err != nil {
		return nil, apperr.New("找不到这次运行的记录，可能已被清理。", err)
	}
	if info.StepID == "" || project.StepIndex(info.StepID) < 0 {
		return nil, apperr.Msg("这次运行的记录不完整，无法恢复。")
	}
	if info.Status != project.Done && info.Status != project.Insufficient {
		return nil, apperr.Msg("只能恢复成功完成的运行。")
	}
	return s.Update(projectID, func(p *project.Project) error {
		stepID := info.StepID
		if info.Params != nil {
			restoreStepParams(&p.Params, info.Params, stepID)
		}
		status := info.Status
		for _, d := range project.StepDefs {
			if d.ID == stepID {
				break
			}
			if len(diffParams(stepParams(info.Params, d.ID), stepParams(&p.Params, d.ID), d.ID)) > 0 {
				status = project.Stale
			}
		}
		e := 0
		if info.Exit != nil {
			e = *info.Exit
		}
		project.MarkStale(p, stepID, false)
		p.Steps[stepID] = &project.StepState{Status: status, LastRun: runID, Exit: &e, Note: info.Note}
		return nil
	})
}

func restoreStepParams(dst, src *project.Params, stepID string) {
	switch stepID {
	case "s2":
		if src.S2 != nil {
			v := *src.S2
			dst.S2 = &v
		}
	case "s3":
		dst.S3 = src.S3
	case "s4":
		if src.S4 != nil {
			v := *src.S4
			if dst.S4 != nil {
				v.Workers = dst.S4.Workers
			}
			dst.S4 = &v
		}
	case "s5":
		dst.S5 = src.S5
	case "s6":
		dst.S6 = src.S6
	}
}

// String is for logs.
func (h HistoryEntry) String() string { return fmt.Sprintf("%s %s", h.RunID, h.Status) }
