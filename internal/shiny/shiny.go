// Package shiny starts one local Shiny app on 127.0.0.1:<free port> for the
// "Shiny 应用" page (guide §10) and stops it with its process group.
package shiny

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/proc"
)

// Timing (guide §10): try every 300 ms, give up after 30 s.
var (
	PollInterval = 300 * time.Millisecond
	StartTimeout = 30 * time.Second
)

// App describes one launchable Shiny app.
// TODO: which lab apps (sha/shb/shc) and where they live is still open (guide §15).
type App struct {
	ID         string
	Dir        string   // app directory with app.R / ui.R+server.R
	Micromamba string   // absolute path
	EnvPrefix  string   // conda env with R + shiny
	ExtraEnv   []string // MAMBA_ROOT_PREFIX etc.
}

// Manager keeps at most one running app.
type Manager struct {
	mu  sync.Mutex
	cur *running
	// Command may be replaced in tests.
	Command func(app App, port int) (string, []string)
}

type running struct {
	id  string
	url string
	p   *proc.Process
}

// NewManager returns a Manager using micromamba run … Rscript -e shiny::runApp.
func NewManager() *Manager { return &Manager{Command: DefaultCommand} }

// DefaultCommand builds the argument array (no shell).
func DefaultCommand(app App, port int) (string, []string) {
	expr := fmt.Sprintf("shiny::runApp(%s, host='127.0.0.1', port=%d, launch.browser=FALSE)", rString(app.Dir), port)
	return app.Micromamba, []string{"run", "-p", app.EnvPrefix, "Rscript", "-e", expr}
}

// rString quotes s as an R single-quoted string literal.
func rString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `'`, `\'`)
	return "'" + s + "'"
}

// FreePort asks the OS for a free port on 127.0.0.1 and releases it.
func FreePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// syncBuffer is a goroutine-safe log buffer.
type syncBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.b.Len() > 1<<20 {
		s.b.Reset()
	}
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// Launch starts app (stopping any other one) and blocks until it accepts
// connections, then returns http://127.0.0.1:<port>/.
func (m *Manager) Launch(app App) (string, error) {
	m.mu.Lock()
	if m.cur != nil && m.cur.id == app.ID {
		select {
		case <-m.cur.p.Done():
		default:
			u := m.cur.url
			m.mu.Unlock()
			return u, nil
		}
	}
	m.mu.Unlock()
	m.Stop()

	port, err := FreePort()
	if err != nil {
		return "", apperr.New("找不到可用的本机端口。", err)
	}
	name, args := m.Command(app, port)
	cmd := exec.Command(name, args...)
	cmd.Env = append(append(os.Environ(), app.ExtraEnv...), "LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8")
	cmd.Dir = app.Dir
	logs := &syncBuffer{}
	cmd.Stdout, cmd.Stderr = logs, logs
	p, err := proc.Start(cmd)
	if err != nil {
		return "", apperr.New("Shiny 应用启动失败。", err)
	}
	addr := "127.0.0.1:" + strconv.Itoa(port)
	deadline := time.Now().Add(StartTimeout)
	for {
		select {
		case <-p.Done():
			return "", apperr.New("Shiny 应用启动后马上退出了，详见日志。", fmt.Errorf("%s", tailString(logs.String(), 2000)))
		default:
		}
		if c, err := net.DialTimeout("tcp", addr, PollInterval); err == nil {
			c.Close()
			break
		}
		if time.Now().After(deadline) {
			p.Stop()
			return "", apperr.New("Shiny 应用 30 秒内没有启动，详见日志。", fmt.Errorf("%s", tailString(logs.String(), 2000)))
		}
		time.Sleep(PollInterval)
	}
	url := "http://" + addr + "/"
	m.mu.Lock()
	m.cur = &running{id: app.ID, url: url, p: p}
	m.mu.Unlock()
	return url, nil
}

// Stop stops the running app, if any.
func (m *Manager) Stop() {
	m.mu.Lock()
	cur := m.cur
	m.cur = nil
	m.mu.Unlock()
	if cur != nil {
		cur.p.Stop()
	}
}

func tailString(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[len(s)-n:]
}
