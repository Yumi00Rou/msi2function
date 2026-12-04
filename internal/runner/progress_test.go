package runner

import (
	"sync"
	"testing"
	"time"
)

func TestParseProgress(t *testing.T) {
	cases := []struct {
		line string
		ok   bool
		want Progress
	}{
		{"##PROGRESS 0.250 start detect_de_features", true, Progress{0.25, "start", "detect_de_features"}},
		{"##PROGRESS 1.000 done build_llm_evidence\r", true, Progress{1, "done", "build_llm_evidence"}},
		{"  ##PROGRESS 0.083 cached read_msi_data", true, Progress{0.083, "cached", "read_msi_data"}},
		{"##PROGRESS 1.5 done x", true, Progress{1, "done", "x"}}, // clamped
		{"##PROGRESS 0.5 skipped x", false, Progress{}},
		{"##PROGRESS abc start x", false, Progress{}},
		{"##PROGRESS 0.5 start", false, Progress{}},
		{"##PROGRESSX 0.5 start x", false, Progress{}},
		{"Loading required package: Cardinal", false, Progress{}},
		{"", false, Progress{}},
	}
	for _, c := range cases {
		got, ok := ParseProgress(c.line)
		if ok != c.ok || (ok && got != c.want) {
			t.Errorf("ParseProgress(%q) = %+v, %v; want %+v, %v", c.line, got, ok, c.want, c.ok)
		}
	}
}

func TestStatusForExit(t *testing.T) {
	cases := []struct {
		code    int
		stopped bool
		want    string
	}{
		{0, false, "done"},
		{3, false, "insufficient"},
		{1, false, "failed"},
		{2, false, "failed"},
		{-1, false, "failed"},
		{-1, true, "stopped"},
		{0, true, "stopped"},
		{3, true, "stopped"},
	}
	for _, c := range cases {
		if got := StatusForExit(c.code, c.stopped); got != c.want {
			t.Errorf("StatusForExit(%d, %v) = %s, want %s", c.code, c.stopped, got, c.want)
		}
	}
}

func TestParseErrorLine(t *testing.T) {
	if m, ok := ParseErrorLine("ERROR: No valid paired tiles"); !ok || m != "No valid paired tiles" {
		t.Errorf("got %q %v", m, ok)
	}
	for _, l := range []string{"Error in foo()", "ERROR:", "warning: ERROR: x"} {
		if _, ok := ParseErrorLine(l); ok {
			t.Errorf("%q should not match", l)
		}
	}
}

func TestThrottle(t *testing.T) {
	var mu sync.Mutex
	var got []int
	th := newThrottle(50*time.Millisecond, func(v int) { mu.Lock(); got = append(got, v); mu.Unlock() })
	for i := 1; i <= 20; i++ {
		th.Offer(i)
	}
	time.Sleep(120 * time.Millisecond)
	th.Flush()
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 2 || got[0] != 1 || got[1] != 20 {
		t.Fatalf("throttled values = %v, want [1 20]", got)
	}
}

func TestLineWriter(t *testing.T) {
	var lines []string
	w := newLineWriter(func(s string) { lines = append(lines, s) })
	w.Write([]byte("a\r\nb"))
	w.Write([]byte("c\nd"))
	w.Flush()
	if len(lines) != 3 || lines[0] != "a" || lines[1] != "bc" || lines[2] != "d" {
		t.Fatalf("lines = %q", lines)
	}
}
