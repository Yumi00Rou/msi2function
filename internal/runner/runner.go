// Package runner runs pipeline steps: it writes runs/<runId>/config.json,
// launches run_stage.R through micromamba, turns its output into events and
// records the result in project.json (guide §8, CONTRACT.md §5–6).
//
// Only one pipeline job runs at a time; a job may contain several steps,
// which run one after another and stop at the first step that is not "done".
package runner

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"sync"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/events"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/proc"
	"msi2function/internal/project"
)

// ProgressInterval is the minimum gap between two run:progress events.
const ProgressInterval = 100 * time.Millisecond

// EnvInfo describes the installed tools at the moment a job starts.
type EnvInfo struct {
	Micromamba   string // absolute path
	EnvPrefix    string // <root>/envs/msidataset
	Script       string // run_stage.R
	RefRoot      string // MSIDATASET_REFERENCE_ROOT ("" = not installed)
	ToolVersion  string
	RefVersion   string
	MsiInstalled bool
	RefInstalled bool
}

// CommandFunc builds the child command. Tests replace it with a helper process.
type CommandFunc func(env EnvInfo, configPath, outDir string) (name string, args []string, extraEnv []string)

// DefaultCommand is `micromamba run -p <env> Rscript run_stage.R --config … --outdir …`.
func DefaultCommand(layout paths.Layout) CommandFunc {
	return func(env EnvInfo, configPath, outDir string) (string, []string, []string) {
		args := []string{"run", "-p", env.EnvPrefix, "Rscript", env.Script, "--config", configPath, "--outdir", outDir}
		extra := append(layout.MambaEnv(),
			"MSIDATASET_REFERENCE_ROOT="+env.RefRoot,
			"LANG=en_US.UTF-8",
			"LC_ALL=en_US.UTF-8",
		)
		return env.Micromamba, args, extra
	}
}

// RunInfo is runs/<runId>/run.json and one row of ListRuns (the frontend's
// RunRecord: id, projectId, stepId, status, started, durationSec, exit,
// params, versions).
type RunInfo struct {
	RunID       string          `json:"id"`
	ProjectID   string          `json:"projectId"`
	JobID       string          `json:"jobId"`
	StepID      string          `json:"stepId"`
	Status      string          `json:"status"`
	Exit        *int            `json:"exit"`
	DurationSec *float64        `json:"durationSec"`
	Params      *project.Params `json:"params,omitempty"`
	Versions    *Versions       `json:"versions,omitempty"`
	Error       string          `json:"error,omitempty"`
	// StageStatus is manifest.json "status" (INSUFFICIENT_FEATURES, …).
	StageStatus string `json:"stageStatus,omitempty"`
	// Note is copied to project.json steps.sN.note.
	Note     string `json:"note,omitempty"`
	Started  string `json:"started"`
	Finished string `json:"finished,omitempty"`
}

// Runner owns the single pipeline job slot.
type Runner struct {
	Layout  paths.Layout
	Store   *project.Store
	Emitter events.Emitter
	Env     func() EnvInfo
	Command CommandFunc
	Now     func() time.Time
	// KeepRuns is how many runs per step to keep (nil or <1: DefaultKeepRuns).
	KeepRuns func() int

	mu  sync.Mutex
	job *job
	seq int
}

type job struct {
	id        string
	projectID string
	steps     []string
	mu        sync.Mutex
	stopped   bool
	cur       *proc.Process
	done      chan struct{}
}

// New returns a Runner with the default micromamba command.
func New(l paths.Layout, store *project.Store, em events.Emitter, env func() EnvInfo) *Runner {
	return &Runner{Layout: l, Store: store, Emitter: em, Env: env, Command: DefaultCommand(l), Now: time.Now}
}

// JobStatus is what the UI needs to show a running job.
type JobStatus struct {
	JobID     string   `json:"jobId"`
	ProjectID string   `json:"projectId"`
	Steps     []string `json:"steps"`
}

// Current returns the running job or nil.
func (r *Runner) Current() *JobStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.job == nil {
		return nil
	}
	return &JobStatus{JobID: r.job.id, ProjectID: r.job.projectID, Steps: append([]string(nil), r.job.steps...)}
}

// Busy reports whether a job is running.
func (r *Runner) Busy() bool { return r.Current() != nil }

// Plan expands the requested steps with every upstream step that is not
// "done" (run_pipeline always runs from the start, and a downstream step
// is meaningless on a stale upstream) and returns them in pipeline order.
func Plan(p *project.Project, stepIDs []string) ([]string, error) {
	want := map[string]bool{}
	last := -1
	for _, id := range stepIDs {
		i := project.StepIndex(id)
		if i < 0 {
			return nil, apperr.Msg(fmt.Sprintf("未知步骤 %s。", id))
		}
		want[id] = true
		if i > last {
			last = i
		}
	}
	if last < 0 {
		return nil, apperr.Msg("没有要运行的步骤。")
	}
	var out []string
	for _, def := range project.StepDefs[:last+1] {
		st := p.Steps[def.ID]
		if want[def.ID] || st == nil || st.Status != project.Done {
			out = append(out, def.ID)
		}
	}
	return out, nil
}

// RunSteps queues stepIDs for projectID and returns the job id immediately.
func (r *Runner) RunSteps(projectID string, stepIDs []string) (string, error) {
	p, err := r.Store.Get(projectID)
	if err != nil {
		return "", err
	}
	steps, err := Plan(p, stepIDs)
	if err != nil {
		return "", err
	}
	env := r.Env()
	view := project.View(p, project.Requirements{MsiInstalled: env.MsiInstalled, RefInstalled: env.RefInstalled})
	for _, id := range steps {
		if st := view.Steps[id]; st.Status == project.Blocked && st.Reason != "upstream" {
			return "", apperr.New(blockMessage(st.Reason), fmt.Errorf("step %s blocked: %s", id, st.Reason))
		}
	}

	r.mu.Lock()
	if r.job != nil {
		r.mu.Unlock()
		return "", apperr.Msg("已有分析任务在运行，请等它结束或先停止。")
	}
	r.seq++
	j := &job{
		id:        fmt.Sprintf("job-%s-%d", r.Now().Format("20060102-150405"), r.seq),
		projectID: projectID,
		steps:     steps,
		done:      make(chan struct{}),
	}
	r.job = j
	r.mu.Unlock()

	go r.runJob(j, env)
	return j.id, nil
}

func blockMessage(reason string) string {
	switch reason {
	case "tool:msi":
		return "请先在「首选项 → 组件」中安装 msidataset 分析环境。"
	case "tool:ref":
		return "第 04–06 步需要先在「首选项 → 组件」中安装参考资源。"
	case "data":
		return "请先在第 01 步添加数据。"
	case "labels":
		return "请先在第 02 步导入区域标注。"
	case "params:s2":
		return "请先在第 02 步选择参照区和对比区。"
	}
	return "上游步骤还没有完成。"
}

// StopRun stops the job; the current step ends as "stopped". It returns
// immediately; run:done arrives when the process tree is gone.
func (r *Runner) StopRun(jobID string) error {
	r.mu.Lock()
	j := r.job
	r.mu.Unlock()
	if j == nil || j.id != jobID {
		return apperr.Msg("这个任务已经结束了。")
	}
	j.mu.Lock()
	j.stopped = true
	cur := j.cur
	j.mu.Unlock()
	if cur != nil {
		go cur.Stop()
	}
	return nil
}

// StopAll stops the running job and waits for it (OnShutdown).
func (r *Runner) StopAll() {
	r.mu.Lock()
	j := r.job
	r.mu.Unlock()
	if j == nil {
		return
	}
	_ = r.StopRun(j.id)
	select {
	case <-j.done:
	case <-time.After(proc.GracePeriod + 5*time.Second):
	}
}

// Wait blocks until the job with jobID has finished (tests).
func (r *Runner) Wait(jobID string) {
	r.mu.Lock()
	j := r.job
	r.mu.Unlock()
	if j != nil && j.id == jobID {
		<-j.done
	}
}

func (r *Runner) runJob(j *job, env EnvInfo) {
	defer func() {
		r.mu.Lock()
		r.job = nil
		r.mu.Unlock()
		close(j.done)
	}()
	for _, stepID := range j.steps {
		j.mu.Lock()
		stopped := j.stopped
		j.mu.Unlock()
		if stopped {
			return
		}
		if status := r.runStep(j, stepID, env); status != project.Done {
			return
		}
	}
}

// newRunID returns YYYYMMDD-HHMMSS-<stepId>, bumping the time by a second
// if two steps start within the same second.
func (r *Runner) newRunID(projectID, stepID string) string {
	t := r.Now()
	for {
		id := t.Format("20060102-150405") + "-" + stepID
		if !fsutil.Exists(r.Layout.Run(projectID, id)) {
			return id
		}
		t = t.Add(time.Second)
	}
}

func (r *Runner) runStep(j *job, stepID string, env EnvInfo) (status string) {
	exit := -1
	runID := r.newRunID(j.projectID, stepID)
	runDir := r.Layout.Run(j.projectID, runID)
	outDir := filepath.Join(runDir, "outputs")
	started := r.Now()
	info := RunInfo{RunID: runID, ProjectID: j.projectID, JobID: j.id, StepID: stepID, Status: project.Running, Started: r.Now().UTC().Format(time.RFC3339)}

	var logMu sync.Mutex
	var logFile *os.File
	var lastError string
	logLine := func(line string, emit bool) {
		logMu.Lock()
		if logFile != nil {
			fmt.Fprintln(logFile, line)
		}
		if msg, ok := ParseErrorLine(line); ok {
			lastError = msg
		}
		logMu.Unlock()
		if emit {
			r.Emitter.Emit(events.RunLog, events.RunLogPayload{JobID: j.id, Line: line})
		}
	}

	finish := func() {
		info.Status = status
		info.Exit = &exit
		info.Finished = r.Now().UTC().Format(time.RFC3339)
		d := r.Now().Sub(started).Seconds()
		info.DurationSec = &d
		logMu.Lock()
		if status == project.Failed {
			info.Error = lastError
		}
		logMu.Unlock()
		if m, err := ReadManifest(outDir); err == nil {
			if m.Status != "" && m.Status != "ERROR" {
				info.StageStatus = m.Status
			}
			info.Note = m.Note()
			if status == project.Failed && info.Error == "" && m.Error != "" {
				info.Error = m.Error
			}
		}
		_ = fsutil.WriteJSON(filepath.Join(runDir, "run.json"), info)
		if p, err := r.Store.Update(j.projectID, func(p *project.Project) error {
			e := exit
			p.Steps[stepID] = &project.StepState{Status: status, LastRun: runID, Exit: &e, Error: info.Error, Note: info.Note}
			return nil
		}); err == nil {
			keep := DefaultKeepRuns
			if r.KeepRuns != nil {
				keep = r.KeepRuns()
			}
			PruneRuns(r.Layout, p, stepID, keep)
		}
		logMu.Lock()
		if logFile != nil {
			logFile.Close()
			logFile = nil
		}
		logMu.Unlock()
		r.Emitter.Emit(events.RunDone, events.RunDonePayload{JobID: j.id, StepID: stepID, Status: status, Exit: exit, Error: info.Error, StageStatus: info.StageStatus})
	}
	fail := func(msg string, err error) string {
		logLine(msg+": "+err.Error(), true)
		logMu.Lock()
		lastError = apperr.MessageOf(err)
		logMu.Unlock()
		status = project.Failed
		finish()
		return status
	}

	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return fail("cannot create run folder", err)
	}
	if f, err := os.Create(filepath.Join(runDir, "run.log")); err == nil {
		logFile = f
	}
	p, err := r.Store.Update(j.projectID, func(p *project.Project) error {
		p.Steps[stepID] = &project.StepState{Status: project.Running, LastRun: runID}
		return nil
	})
	if err != nil {
		return fail("cannot update project.json", err)
	}
	cfg, err := BuildConfig(p, stepID, ConfigInput{
		Layout: r.Layout, RefRoot: env.RefRoot, ToolVersion: env.ToolVersion, RefVersion: env.RefVersion, GOOS: runtime.GOOS,
	})
	if err != nil {
		return fail("cannot build config.json", err)
	}
	cfgPath := filepath.Join(runDir, "config.json")
	if err := fsutil.WriteJSON(cfgPath, cfg); err != nil {
		return fail("cannot write config.json", err)
	}
	params := p.Params
	info.Params = &params
	info.Versions = &cfg.Versions
	_ = fsutil.WriteJSON(filepath.Join(runDir, "run.json"), info)

	th := newThrottle(ProgressInterval, func(pl events.RunProgressPayload) { r.Emitter.Emit(events.RunProgress, pl) })
	handle := func(line string) {
		if pr, ok := ParseProgress(line); ok {
			th.Offer(events.RunProgressPayload{JobID: j.id, StepID: stepID, Fraction: pr.Fraction, Stage: pr.Stage, Event: pr.Event})
			return
		}
		logLine(line, true)
	}
	stdout, stderr := newLineWriter(handle), newLineWriter(handle)

	name, args, extra := r.Command(env, cfgPath, outDir)
	cmd := exec.Command(name, args...)
	cmd.Dir = runDir
	cmd.Env = append(os.Environ(), extra...)
	cmd.Stdout, cmd.Stderr = stdout, stderr

	j.mu.Lock()
	if j.stopped {
		j.mu.Unlock()
		status = project.Stopped
		finish()
		return status
	}
	pr, err := proc.Start(cmd)
	if err != nil {
		j.mu.Unlock()
		return fail("cannot start "+name, err)
	}
	j.cur = pr
	j.mu.Unlock()

	awake := proc.KeepAwake(pr.Pid())
	exit, _ = pr.Wait()
	awake()
	stdout.Flush()
	stderr.Flush()
	th.Flush()
	// The exit code lives in the log (the UI's error box shows only the message).
	logLine("[run_stage.R] exit code "+strconv.Itoa(exit), true)

	j.mu.Lock()
	j.cur = nil
	userStop := j.stopped || pr.StoppedByUser()
	j.mu.Unlock()

	status = StatusForExit(exit, userStop)
	finish()
	return status
}
