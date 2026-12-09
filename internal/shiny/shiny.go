// Package shiny runs the registered Shiny apps (tools/shiny/shiny_apps.json) the way
// tidymass-software does (backend/shiny-tool.R + electron/shiny.cjs, commit 5ecb8e1):
// each app has a private R library, is installed from GitHub with remotes, starts in its
// own R process on 127.0.0.1:<free port> and counts as running once the page answers
// HTTP 200. One instance per app; Stop / StopAll end the whole process tree.
package shiny

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/proc"
)

// Spec is one entry of shiny_apps.json. Launch is an exported function name, never R code.
type Spec struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Icon          string   `json:"icon"`
	Package       string   `json:"package"`
	MinVersion    string   `json:"min_version"`
	Source        string   `json:"source"`
	Deps          []string `json:"deps"`
	Launch        string   `json:"launch"`
	DescriptionEn string   `json:"description_en"`
	DescriptionZh string   `json:"description_zh"`
}

// States of an app.
const (
	NotInstalled = "not_installed"
	Installing   = "installing"
	Stopped      = "stopped"
	Starting     = "starting"
	Running      = "running"
	Failed       = "failed"
)

// Status is what the Shiny page shows for one app.
type Status struct {
	Spec
	State    string `json:"state"`
	Version  string `json:"version"`  // installed version ("" when not installed)
	Outdated bool   `json:"outdated"` // installed version below min_version
	URL      string `json:"url"`
	Error    string `json:"error"`
}

// Command builds the R command for shiny_tool.R with one request file.
type Command func(requestFile string) (name string, args []string, env []string, err error)

// Timing: poll the page every PollInterval; give up after StartTimeout.
var (
	PollInterval = time.Second
	StartTimeout = 60 * time.Second
)

type job struct {
	p      *proc.Process
	action string
	log    *os.File
	stop   bool
}

// Manager owns the app processes.
type Manager struct {
	Registry string // shiny_apps.json
	Root     string // <data root>/shiny: <id>/library, logs, requests
	Command  Command
	Emit     func(name string, payload any)

	mu    sync.Mutex
	jobs  map[string]*job
	state map[string]*Status
}

// NewManager reads nothing yet; List loads the registry each time it is called.
func NewManager(registry, root string, cmd Command, emit func(string, any)) *Manager {
	return &Manager{Registry: registry, Root: root, Command: cmd, Emit: emit, jobs: map[string]*job{}, state: map[string]*Status{}}
}

func (m *Manager) specs() ([]Spec, error) {
	b, err := os.ReadFile(m.Registry)
	if err != nil {
		return nil, apperr.New("Shiny 应用列表读不出来。", err)
	}
	var s []Spec
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, apperr.New("Shiny 应用列表格式不对。", err)
	}
	return s, nil
}

func (m *Manager) library(id string) string { return filepath.Join(m.Root, id, "library") }

// installedVersion reads <library>/<package>/DESCRIPTION.
func (m *Manager) installedVersion(s Spec) string {
	b, err := os.ReadFile(filepath.Join(m.library(s.ID), s.Package, "DESCRIPTION"))
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(strings.ReplaceAll(string(b), "\r\n", "\n"), "\n") {
		if v, ok := strings.CutPrefix(line, "Version:"); ok {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// versionLess compares dotted/dashed numeric versions (R package style).
func versionLess(a, b string) bool {
	split := func(v string) []int {
		var out []int
		for _, p := range strings.FieldsFunc(v, func(r rune) bool { return r == '.' || r == '-' }) {
			n, _ := strconv.Atoi(p)
			out = append(out, n)
		}
		return out
	}
	x, y := split(a), split(b)
	for i := 0; i < len(x) || i < len(y); i++ {
		var p, q int
		if i < len(x) {
			p = x[i]
		}
		if i < len(y) {
			q = y[i]
		}
		if p != q {
			return p < q
		}
	}
	return false
}

func (m *Manager) statusLocked(s Spec) *Status {
	st := m.state[s.ID]
	if st == nil {
		st = &Status{}
		m.state[s.ID] = st
	}
	st.Spec = s
	st.Version = m.installedVersion(s)
	st.Outdated = st.Version != "" && s.MinVersion != "" && versionLess(st.Version, s.MinVersion)
	if _, busy := m.jobs[s.ID]; !busy {
		switch {
		case st.State == Failed:
		case st.Version == "":
			st.State = NotInstalled
		default:
			st.State = Stopped
		}
	}
	return st
}

// List returns every registered app with its state.
func (m *Manager) List() ([]Status, error) {
	specs, err := m.specs()
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Status, 0, len(specs))
	for _, s := range specs {
		out = append(out, *m.statusLocked(s))
	}
	return out, nil
}

func (m *Manager) spec(id string) (Spec, error) {
	specs, err := m.specs()
	if err != nil {
		return Spec{}, err
	}
	for _, s := range specs {
		if s.ID == id {
			return s, nil
		}
	}
	return Spec{}, apperr.Msg(fmt.Sprintf("找不到 Shiny 应用 %s。", id))
}

func (m *Manager) emit(st *Status) {
	if m.Emit != nil {
		m.Emit("shiny:status", *st)
	}
}

// launch starts shiny_tool.R for one action and returns the job. Caller holds m.mu.
func (m *Manager) launchLocked(s Spec, action string, port int) (*job, error) {
	dir := filepath.Join(m.Root, s.ID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, apperr.New("无法创建 Shiny 应用文件夹。", err)
	}
	req := map[string]any{
		"action": action, "package": s.Package, "source": s.Source, "deps": s.Deps, "launch": s.Launch,
		"library": filepath.ToSlash(m.library(s.ID)), "port": port,
		"result": filepath.ToSlash(filepath.Join(dir, action+"-result.json")),
	}
	reqFile := filepath.Join(dir, action+".json")
	b, _ := json.Marshal(req)
	if err := os.WriteFile(reqFile, b, 0o644); err != nil {
		return nil, apperr.New("无法写入 Shiny 请求文件。", err)
	}
	name, args, env, err := m.Command(reqFile)
	if err != nil {
		return nil, err
	}
	logf, err := os.Create(filepath.Join(dir, action+".log"))
	if err != nil {
		return nil, apperr.New("无法写入 Shiny 日志。", err)
	}
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), env...)
	cmd.Stdout, cmd.Stderr = logf, logf
	p, err := proc.Start(cmd)
	if err != nil {
		logf.Close()
		return nil, apperr.New("无法启动 R。", err)
	}
	j := &job{p: p, action: action, log: logf}
	m.jobs[s.ID] = j
	return j, nil
}

func (m *Manager) tail(id, action string) string {
	b, _ := os.ReadFile(filepath.Join(m.Root, id, action+".log"))
	s := strings.TrimSpace(string(b))
	if len(s) > 1500 {
		s = s[len(s)-1500:]
	}
	if i := strings.LastIndex(s, "Error"); i >= 0 {
		return strings.TrimSpace(s[i:])
	}
	return s
}

// Install installs the app (dependencies first) into its private library.
func (m *Manager) Install(id string) error {
	s, err := m.spec(id)
	if err != nil {
		return err
	}
	m.mu.Lock()
	if _, busy := m.jobs[id]; busy {
		m.mu.Unlock()
		return apperr.Msg("这个应用正在安装或运行。")
	}
	j, err := m.launchLocked(s, "install", 0)
	if err != nil {
		m.mu.Unlock()
		return err
	}
	st := m.statusLocked(s)
	st.State, st.Error, st.URL = Installing, "", ""
	m.emit(st)
	m.mu.Unlock()
	go func() {
		code, _ := j.p.Wait()
		j.log.Close()
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(m.jobs, id)
		st := m.statusLocked(s)
		switch {
		case j.stop:
			st.State, st.Error = NotInstalled, ""
			if st.Version != "" {
				st.State = Stopped
			}
		case code != 0 || st.Version == "":
			st.State, st.Error = Failed, m.tail(id, "install")
		default:
			st.State, st.Error = Stopped, ""
		}
		m.emit(st)
	}()
	return nil
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// Start launches the app (or returns its state if it already runs) and reports
// running once http://127.0.0.1:<port> answers 200, failed after StartTimeout.
func (m *Manager) Start(id string) (Status, error) {
	s, err := m.spec(id)
	if err != nil {
		return Status{}, err
	}
	m.mu.Lock()
	st := m.statusLocked(s)
	if j, busy := m.jobs[id]; busy {
		defer m.mu.Unlock()
		if j.action == "start" {
			return *st, nil // one instance per app
		}
		return *st, apperr.Msg("这个应用正在安装。")
	}
	if st.Version == "" {
		m.mu.Unlock()
		return *st, apperr.Msg("请先安装这个应用。")
	}
	port, err := freePort()
	if err != nil {
		m.mu.Unlock()
		return *st, apperr.New("找不到空闲端口。", err)
	}
	j, err := m.launchLocked(s, "start", port)
	if err != nil {
		m.mu.Unlock()
		return *st, err
	}
	url := "http://127.0.0.1:" + strconv.Itoa(port)
	st.State, st.Error, st.URL = Starting, "", ""
	m.emit(st)
	out := *st
	m.mu.Unlock()

	ready := make(chan struct{})
	go func() { // readiness: HTTP 200 within StartTimeout
		// Generous per-request timeout: a large app (MAPA) renders its first page for
		// several seconds, and abandoned requests would keep its single R thread busy.
		client := &http.Client{Timeout: 10 * time.Second}
		deadline := time.Now().Add(StartTimeout)
		for time.Now().Before(deadline) {
			select {
			case <-j.p.Done():
				return
			case <-time.After(PollInterval):
			}
			if resp, err := client.Get(url); err == nil {
				io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					m.mu.Lock()
					if m.jobs[id] == j {
						st := m.statusLocked(s)
						st.State, st.URL = Running, url
						m.emit(st)
					}
					m.mu.Unlock()
					close(ready)
					return
				}
			}
		}
		m.mu.Lock()
		if m.jobs[id] == j && !j.stop {
			st := m.statusLocked(s)
			st.Error = fmt.Sprintf("timeout:%d", int(StartTimeout.Seconds())) // translated by the UI
			j.stop = true
			m.mu.Unlock()
			j.p.Stop()
			return
		}
		m.mu.Unlock()
	}()
	go func() { // exit: stopped by the user, or failed
		code, _ := j.p.Wait()
		j.log.Close()
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.jobs[id] == j {
			delete(m.jobs, id)
		}
		st := m.statusLocked(s)
		st.URL = ""
		select {
		case <-ready:
		default:
		}
		switch {
		case j.stop && st.Error == "":
			st.State = Stopped
		case j.stop:
			st.State = Failed // timed out
		default:
			st.State = Failed
			st.Error = m.tail(id, "start")
			if st.Error == "" {
				st.Error = fmt.Sprintf("exit:%d", code) // translated by the UI
			}
		}
		m.emit(st)
	}()
	return out, nil
}

// Stop ends one app (its whole process tree).
func (m *Manager) Stop(id string) {
	m.mu.Lock()
	j := m.jobs[id]
	if j != nil {
		j.stop = true
	}
	m.mu.Unlock()
	if j != nil {
		j.p.Stop()
	}
}

// StopAll ends every app process (app shutdown) and waits briefly for them.
func (m *Manager) StopAll() {
	m.mu.Lock()
	var all []*job
	for _, j := range m.jobs {
		j.stop = true
		all = append(all, j)
	}
	m.mu.Unlock()
	for _, j := range all {
		j.p.Stop()
	}
	for _, j := range all {
		select {
		case <-j.p.Done():
		case <-time.After(5 * time.Second):
		}
	}
}

// Log returns the last part of the app's latest log (install or start).
func (m *Manager) Log(id string) (string, error) {
	if _, err := m.spec(id); err != nil {
		return "", err
	}
	dir := filepath.Join(m.Root, id)
	var best string
	var when time.Time
	for _, a := range []string{"install", "start"} {
		if fi, err := os.Stat(filepath.Join(dir, a+".log")); err == nil && fi.ModTime().After(when) {
			best, when = a, fi.ModTime()
		}
	}
	if best == "" {
		return "", nil
	}
	b, err := os.ReadFile(filepath.Join(dir, best+".log"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if len(b) > 100000 {
		b = b[len(b)-100000:]
	}
	return string(b), nil
}
