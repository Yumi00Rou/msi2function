// Package events holds the event names and payloads of CONTRACT.md §8 and a
// small Emitter interface so the internal packages do not import Wails.
package events

import "sync"

const (
	ImportProgress = "import:progress"
	RunProgress    = "run:progress"
	RunLog         = "run:log"
	RunDone        = "run:done"
	ToolProgress   = "tool:progress"
	ToolDone       = "tool:done"
)

// Emitter pushes an event to the frontend (runtime.EventsEmit in the app).
type Emitter interface {
	Emit(name string, payload any)
}

// Func adapts a function to Emitter.
type Func func(name string, payload any)

func (f Func) Emit(name string, payload any) { f(name, payload) }

// Nop discards events.
var Nop Emitter = Func(func(string, any) {})

type ImportProgressPayload struct {
	ProjectID string `json:"projectId"`
	Copied    int64  `json:"copied"`
	Total     int64  `json:"total"`
}

type RunProgressPayload struct {
	JobID    string  `json:"jobId"`
	StepID   string  `json:"stepId"`
	Fraction float64 `json:"fraction"`
	Stage    string  `json:"stage"`
	Event    string  `json:"event"`
}

type RunLogPayload struct {
	JobID string `json:"jobId"`
	Line  string `json:"line"`
}

type RunDonePayload struct {
	JobID  string `json:"jobId"`
	StepID string `json:"stepId"`
	Status string `json:"status"`
	Exit   int    `json:"exit"`
	// Additions to CONTRACT.md §8 (proposed): Error is the text after
	// "ERROR: " on the last such stderr line when status is failed;
	// StageStatus is manifest.json "status" (e.g. UNRESOLVED_REGIONS) when
	// status is insufficient.
	Error       string `json:"error,omitempty"`
	StageStatus string `json:"stageStatus,omitempty"`
}

type ToolProgressPayload struct {
	ToolID   string  `json:"toolId"`
	Phase    string  `json:"phase"`
	Fraction float64 `json:"fraction"` // -1 = indeterminate
}

type ToolDonePayload struct {
	ToolID string `json:"toolId"`
	OK     bool   `json:"ok"`
	Error  string `json:"error"`
}

// Recorder is an Emitter for tests.
type Recorder struct {
	mu     sync.Mutex
	Events []Recorded
}

type Recorded struct {
	Name    string
	Payload any
}

func (r *Recorder) Emit(name string, payload any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.Events = append(r.Events, Recorded{name, payload})
}

// Named returns the payloads of all events with the given name.
func (r *Recorder) Named(name string) []any {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []any
	for _, e := range r.Events {
		if e.Name == name {
			out = append(out, e.Payload)
		}
	}
	return out
}
