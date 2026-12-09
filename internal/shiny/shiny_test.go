package shiny

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestHelperProcess plays shiny_tool.R. SHINY_HELPER picks the behaviour; the
// request file (last argument) carries the port and library like the real script.
func TestHelperProcess(t *testing.T) {
	mode := os.Getenv("SHINY_HELPER")
	if mode == "" {
		return
	}
	var req struct {
		Action, Package, Library string
		Port                     int
	}
	b, _ := os.ReadFile(os.Args[len(os.Args)-1])
	_ = json.Unmarshal(b, &req)
	switch {
	case req.Action == "install" && mode != "crash":
		_ = os.MkdirAll(filepath.Join(req.Library, req.Package), 0o755)
		_ = os.WriteFile(filepath.Join(req.Library, req.Package, "DESCRIPTION"), []byte("Package: "+req.Package+"\nVersion: 1.1.0\n"), 0o644)
		os.Exit(0)
	case mode == "serve":
		time.Sleep(300 * time.Millisecond)
		l, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(req.Port))
		if err != nil {
			os.Exit(2)
		}
		_ = http.Serve(l, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("hello shiny")) }))
	case mode == "hang":
		time.Sleep(time.Minute)
	case mode == "crash":
		os.Stderr.WriteString("Error in loadNamespace(x) : there is no package called 'mapa'\n")
		os.Exit(1)
	}
}

type recorder struct {
	mu  sync.Mutex
	got []Status
}

func (r *recorder) emit(_ string, p any) {
	r.mu.Lock()
	r.got = append(r.got, p.(Status))
	r.mu.Unlock()
}

func newTestManager(t *testing.T, mode string) (*Manager, *recorder) {
	t.Helper()
	dir := t.TempDir()
	reg := filepath.Join(dir, "shiny_apps.json")
	_ = os.WriteFile(reg, []byte(`[{"id":"mapa","name":"MAPA","package":"mapashiny","min_version":"1.1.0","source":"github:jaspershen-lab/mapashiny","launch":"run_mapa_shiny"}]`), 0o644)
	rec := &recorder{}
	m := NewManager(reg, filepath.Join(dir, "shiny"), func(request string) (string, []string, []string, error) {
		return os.Args[0], []string{"-test.run=^TestHelperProcess$", request}, []string{"SHINY_HELPER=" + mode}, nil
	}, rec.emit)
	return m, rec
}

func waitState(t *testing.T, m *Manager, want string) Status {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		l, err := m.List()
		if err != nil {
			t.Fatal(err)
		}
		if l[0].State == want {
			return l[0]
		}
		time.Sleep(100 * time.Millisecond)
	}
	l, _ := m.List()
	t.Fatalf("state %q, want %q (error %q)", l[0].State, want, l[0].Error)
	return Status{}
}

func TestInstallStartStop(t *testing.T) {
	PollInterval = 100 * time.Millisecond
	m, _ := newTestManager(t, "serve")
	if l, _ := m.List(); l[0].State != NotInstalled {
		t.Fatalf("fresh state %q", l[0].State)
	}
	if _, err := m.Start("mapa"); err == nil {
		t.Fatal("start before install accepted")
	}
	if err := m.Install("mapa"); err != nil {
		t.Fatal(err)
	}
	st := waitState(t, m, Stopped)
	if st.Version != "1.1.0" || st.Outdated {
		t.Fatalf("installed %+v", st)
	}
	if _, err := m.Start("mapa"); err != nil {
		t.Fatal(err)
	}
	st = waitState(t, m, Running)
	resp, err := http.Get(st.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	again, _ := m.Start("mapa") // one instance per app
	if again.URL != st.URL {
		t.Errorf("second start gave %q, want %q", again.URL, st.URL)
	}
	m.Stop("mapa")
	waitState(t, m, Stopped)
	if _, err := http.Get(st.URL); err == nil {
		t.Error("app still answers after Stop")
	}
}

func TestStartFailureAndTimeout(t *testing.T) {
	PollInterval = 100 * time.Millisecond
	m, _ := newTestManager(t, "crash")
	_ = os.MkdirAll(filepath.Join(m.library("mapa"), "mapashiny"), 0o755)
	_ = os.WriteFile(filepath.Join(m.library("mapa"), "mapashiny", "DESCRIPTION"), []byte("Version: 1.0.0\n"), 0o644)
	if l, _ := m.List(); !l[0].Outdated {
		t.Error("1.0.0 < min_version 1.1.0 not flagged")
	}
	if _, err := m.Start("mapa"); err != nil {
		t.Fatal(err)
	}
	st := waitState(t, m, Failed)
	if !strings.Contains(st.Error, "there is no package called 'mapa'") {
		t.Errorf("error %q", st.Error)
	}
	if log, _ := m.Log("mapa"); !strings.Contains(log, "no package called") {
		t.Errorf("log %q", log)
	}

	old := StartTimeout
	StartTimeout = 700 * time.Millisecond
	defer func() { StartTimeout = old }()
	m2, _ := newTestManager(t, "hang")
	_ = os.MkdirAll(filepath.Join(m2.library("mapa"), "mapashiny"), 0o755)
	_ = os.WriteFile(filepath.Join(m2.library("mapa"), "mapashiny", "DESCRIPTION"), []byte("Version: 1.1.0\n"), 0o644)
	if _, err := m2.Start("mapa"); err != nil {
		t.Fatal(err)
	}
	st = waitState(t, m2, Failed)
	if !strings.HasPrefix(st.Error, "timeout:") {
		t.Errorf("timeout error %q", st.Error)
	}
}

func TestStopAll(t *testing.T) {
	PollInterval = 100 * time.Millisecond
	m, _ := newTestManager(t, "serve")
	if err := m.Install("mapa"); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, Stopped)
	if _, err := m.Start("mapa"); err != nil {
		t.Fatal(err)
	}
	st := waitState(t, m, Running)
	m.StopAll()
	if _, err := http.Get(st.URL); err == nil {
		t.Error("app still answers after StopAll")
	}
}

func TestVersionLess(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.0.0", "1.1.0", true}, {"1.1.0", "1.1.0", false}, {"1.10.0", "1.9.9", false}, {"1.1", "1.1.0.1", true}} {
		if got := versionLess(c.a, c.b); got != c.want {
			t.Errorf("versionLess(%s, %s) = %v", c.a, c.b, got)
		}
	}
}
