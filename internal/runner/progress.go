package runner

import (
	"bytes"
	"strconv"
	"strings"
	"sync"
	"time"

	"msi2function/internal/project"
)

// Progress is one parsed ##PROGRESS line (CONTRACT.md §6):
//
//	##PROGRESS <fraction 0-1> <event: cached|start|done> <stage>
type Progress struct {
	Fraction float64
	Event    string
	Stage    string
}

const progressPrefix = "##PROGRESS"

// ParseProgress parses a ##PROGRESS line. ok is false for any other line and
// for malformed progress lines (those are then logged like normal output).
func ParseProgress(line string) (p Progress, ok bool) {
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, progressPrefix) {
		return p, false
	}
	f := strings.Fields(line[len(progressPrefix):])
	if len(line) > len(progressPrefix) && line[len(progressPrefix)] != ' ' && line[len(progressPrefix)] != '\t' {
		return p, false
	}
	if len(f) != 3 {
		return p, false
	}
	frac, err := strconv.ParseFloat(f[0], 64)
	if err != nil || frac != frac { // NaN
		return p, false
	}
	switch f[1] {
	case "cached", "start", "done":
	default:
		return p, false
	}
	if frac < 0 {
		frac = 0
	}
	if frac > 1 {
		frac = 1
	}
	return Progress{Fraction: frac, Event: f[1], Stage: f[2]}, true
}

// StatusForExit maps an exit code to a step status (CONTRACT.md §6):
// 0 done, 3 insufficient, anything else failed; a user stop always wins.
func StatusForExit(code int, stoppedByUser bool) string {
	switch {
	case stoppedByUser:
		return project.Stopped
	case code == 0:
		return project.Done
	case code == 3:
		return project.Insufficient
	default:
		return project.Failed
	}
}

// throttle forwards at most one value per interval; the latest suppressed
// value is delivered when the interval ends (so the bar never sticks).
type throttle[T any] struct {
	mu       sync.Mutex
	interval time.Duration
	last     time.Time
	pending  *T
	timer    *time.Timer
	emit     func(T)
}

func newThrottle[T any](interval time.Duration, emit func(T)) *throttle[T] {
	return &throttle[T]{interval: interval, emit: emit}
}

func (t *throttle[T]) Offer(v T) {
	t.mu.Lock()
	now := time.Now()
	if t.pending == nil && now.Sub(t.last) >= t.interval {
		t.last = now
		t.mu.Unlock()
		t.emit(v)
		return
	}
	t.pending = &v
	if t.timer == nil {
		wait := t.interval - now.Sub(t.last)
		if wait < 0 {
			wait = 0
		}
		t.timer = time.AfterFunc(wait, t.fire)
	}
	t.mu.Unlock()
}

func (t *throttle[T]) fire() {
	t.mu.Lock()
	t.timer = nil
	p := t.pending
	t.pending = nil
	if p != nil {
		t.last = time.Now()
	}
	t.mu.Unlock()
	if p != nil {
		t.emit(*p)
	}
}

// Flush delivers a pending value immediately (end of run).
func (t *throttle[T]) Flush() {
	t.mu.Lock()
	if t.timer != nil {
		t.timer.Stop()
		t.timer = nil
	}
	p := t.pending
	t.pending = nil
	t.mu.Unlock()
	if p != nil {
		t.emit(*p)
	}
}

// lineWriter is an io.Writer that calls fn for every complete line.
type lineWriter struct {
	mu  sync.Mutex
	buf []byte
	fn  func(string)
}

func newLineWriter(fn func(string)) *lineWriter { return &lineWriter{fn: fn} }

func (w *lineWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf = append(w.buf, p...)
	for {
		i := bytes.IndexByte(w.buf, '\n')
		if i < 0 {
			break
		}
		line := strings.TrimRight(string(w.buf[:i]), "\r")
		w.buf = w.buf[i+1:]
		w.fn(line)
	}
	// Guard against a child that never prints a newline.
	if len(w.buf) > 1<<20 {
		w.fn(string(w.buf))
		w.buf = nil
	}
	return len(p), nil
}

// Flush emits a trailing partial line.
func (w *lineWriter) Flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.buf) > 0 {
		w.fn(strings.TrimRight(string(w.buf), "\r"))
		w.buf = nil
	}
}

// ParseErrorLine recognises the final stderr line of a failed run_stage.R,
// "ERROR: <one sentence>" (CONTRACT.md §6), and returns the sentence.
func ParseErrorLine(line string) (string, bool) {
	const prefix = "ERROR:"
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, prefix) {
		return "", false
	}
	msg := strings.TrimSpace(line[len(prefix):])
	return msg, msg != ""
}
