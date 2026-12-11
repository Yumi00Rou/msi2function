// Package toolsrv runs the stand-alone Tools: one long-lived R process
// (tools/msidataset/tools_worker.R) that keeps the loaded imzML dataset in
// memory and answers JSON requests, one at a time.
//
// Protocol (see tools_worker.R): one JSON request per stdin line; the worker
// prints "##PROGRESS <id> <fraction> <stage>" lines and then exactly one
// "##RESULT <id> <json>" or "##ERROR <id> <message>". "##READY" after start.
package toolsrv

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/proc"
)

// Command builds the worker command line (Rscript tools_worker.R --cache <dir>).
type Command func() (name string, args []string, env []string, err error)

// Progress is emitted as the "tools:progress" event.
type Progress struct {
	Fraction float64 `json:"fraction"`
	Stage    string  `json:"stage"`
	Cmd      string  `json:"cmd"`
}

// ErrCancelled is returned to a request whose worker was stopped by Cancel.
var ErrCancelled = errors.New("cancelled")

// Server owns the worker process.
type Server struct {
	Command Command
	Emit    func(name string, payload any)

	reqMu sync.Mutex // one request at a time (R is single-threaded)

	mu        sync.Mutex
	p         *proc.Process
	stdin     io.WriteCloser
	lines     chan string
	exited    chan struct{}
	cancelled bool
	nextID    int
	path      string          // dataset the user chose
	loadArgs  map[string]any  // extra "load" parameters (mz of a pixel CSV)
	info      json.RawMessage // load result, nil when the worker does not hold the dataset
	log       []string
}

const logMax = 400

func (s *Server) addLog(line string) {
	s.mu.Lock()
	s.log = append(s.log, line)
	if len(s.log) > logMax {
		s.log = s.log[len(s.log)-logMax:]
	}
	s.mu.Unlock()
}

// Log returns the last worker output lines (stderr and non-protocol stdout).
func (s *Server) Log() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.log...)
}

// Current returns the dataset path and its load result ("" / nil when none).
func (s *Server) Current() (string, json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.path, s.info
}

// start launches the worker and waits for ##READY. Caller holds reqMu.
func (s *Server) start() error {
	s.mu.Lock()
	if s.p != nil && s.cancelled {
		// Cancel stopped this worker; wait until it is gone, then start afresh.
		exited := s.exited
		s.mu.Unlock()
		select {
		case <-exited:
		case <-time.After(15 * time.Second):
		}
		s.mu.Lock()
		s.p = nil
	}
	if s.p != nil {
		select {
		case <-s.exited:
			s.p = nil
		default:
			s.mu.Unlock()
			return nil
		}
	}
	s.mu.Unlock()
	if s.Command == nil {
		return apperr.Msg("分析环境未安装，无法使用工具。")
	}
	name, args, env, err := s.Command()
	if err != nil {
		return err
	}
	cmd := exec.Command(name, args...)
	cmd.Env = append(cmd.Environ(), env...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return apperr.New("无法启动工具进程。", err)
	}
	outR, outW := io.Pipe()
	cmd.Stdout = outW
	cmd.Stderr = writerFunc(func(b []byte) (int, error) {
		for _, l := range strings.Split(strings.TrimRight(string(b), "\r\n"), "\n") {
			if l = strings.TrimRight(l, "\r"); l != "" {
				s.addLog(l)
			}
		}
		return len(b), nil
	})
	p, err := proc.Start(cmd)
	if err != nil {
		return apperr.New("无法启动工具进程。", err)
	}
	lines := make(chan string, 64)
	exited := make(chan struct{})
	go func() {
		br := bufio.NewReaderSize(outR, 1<<20)
		for {
			l, err := br.ReadString('\n')
			if l = strings.TrimRight(l, "\r\n"); l != "" {
				if strings.HasPrefix(l, "##") {
					lines <- l
				} else {
					s.addLog(l)
				}
			}
			if err != nil {
				close(lines)
				return
			}
		}
	}()
	go func() {
		<-p.Done()
		_ = outW.Close()
		close(exited)
	}()
	s.mu.Lock()
	s.p, s.stdin, s.lines, s.exited, s.cancelled, s.info = p, stdin, lines, exited, false, nil
	s.mu.Unlock()
	timeout := time.After(3 * time.Minute)
	for {
		select {
		case l, ok := <-lines:
			if !ok {
				return s.workerDied()
			}
			if l == "##READY" {
				return nil
			}
		case <-timeout:
			p.Stop()
			return apperr.Msg("工具进程启动超时。")
		}
	}
}

func (s *Server) workerDied() error {
	s.mu.Lock()
	cancelled := s.cancelled
	tail := s.log
	if len(tail) > 3 {
		tail = tail[len(tail)-3:]
	}
	s.p, s.info = nil, nil
	s.mu.Unlock()
	if cancelled {
		return ErrCancelled
	}
	return apperr.New("工具进程意外退出。", errors.New(strings.Join(tail, " | ")))
}

// request sends one command and waits for its result. Caller holds reqMu.
func (s *Server) request(cmd string, params any) (json.RawMessage, error) {
	if err := s.start(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	s.nextID++
	id := s.nextID
	stdin, lines := s.stdin, s.lines
	s.mu.Unlock()
	body, err := json.Marshal(map[string]any{"id": id, "cmd": cmd, "params": params})
	if err != nil {
		return nil, err
	}
	if _, err := stdin.Write(append(body, '\n')); err != nil {
		return nil, s.workerDied()
	}
	sid := strconv.Itoa(id)
	for l := range lines {
		kind, rest, _ := strings.Cut(l, " ")
		rid, payload, _ := strings.Cut(rest, " ")
		if rid != sid && kind != "##ERROR" {
			continue
		}
		switch kind {
		case "##PROGRESS":
			frac, stage, _ := strings.Cut(payload, " ")
			f, _ := strconv.ParseFloat(frac, 64)
			if s.Emit != nil {
				s.Emit("tools:progress", Progress{Fraction: f, Stage: stage, Cmd: cmd})
			}
		case "##RESULT":
			return json.RawMessage(payload), nil
		case "##ERROR":
			return nil, apperr.New(fmt.Sprintf("工具运行出错：%s", payload), errors.New(payload))
		}
	}
	return nil, s.workerDied()
}

// Load reads a dataset into the worker; its result describes the dataset.
func (s *Server) Load(path string, workers int) (json.RawMessage, error) {
	return s.LoadWith(path, nil, workers)
}

// LoadWith is Load with extra "load" parameters, e.g. {"mz": <m/z list file
// or values>} for a pixel CSV.
func (s *Server) LoadWith(path string, extra map[string]any, workers int) (json.RawMessage, error) {
	s.reqMu.Lock()
	defer s.reqMu.Unlock()
	return s.loadLocked(path, extra, workers)
}

// LoadArgs returns the extra load parameters of the current dataset.
func (s *Server) LoadArgs() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadArgs
}

func (s *Server) loadLocked(path string, extra map[string]any, workers int) (json.RawMessage, error) {
	s.mu.Lock()
	s.path, s.loadArgs = path, extra
	s.mu.Unlock()
	req := map[string]any{"path": path, "workers": workers}
	for k, v := range extra {
		req[k] = v
	}
	res, err := s.request("load", req)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	s.info = res
	s.mu.Unlock()
	return res, nil
}

// Run executes a tool on the loaded dataset, reloading it first when the
// worker was restarted (after Cancel or a crash).
func (s *Server) Run(cmd string, params json.RawMessage, workers int) (json.RawMessage, error) {
	if err := knownTool(cmd); err != nil {
		return nil, err
	}
	s.reqMu.Lock()
	defer s.reqMu.Unlock()
	path, info := s.Current()
	if path == "" {
		return nil, apperr.Msg("请先载入数据集。")
	}
	if info == nil || !s.alive() {
		if _, err := s.loadLocked(path, s.LoadArgs(), workers); err != nil {
			return nil, err
		}
	}
	return s.request(cmd, params)
}

func knownTool(cmd string) error {
	switch cmd {
	case "ion_image", "tic_image", "mean_spectrum", "segment", "roi_stats", "diff", "group_values":
		return nil
	}
	return apperr.Msg(fmt.Sprintf("未知工具 %s。", cmd))
}

// RunOn executes a tool on the dataset path (with extra load parameters),
// loading it first unless the worker already holds exactly that dataset.
// The dataset then stays loaded: the Tools page shows it as its dataset.
func (s *Server) RunOn(path string, extra map[string]any, cmd string, params json.RawMessage, workers int) (json.RawMessage, error) {
	if err := knownTool(cmd); err != nil {
		return nil, err
	}
	s.reqMu.Lock()
	defer s.reqMu.Unlock()
	cur, info := s.Current()
	if cur != path || !reflect.DeepEqual(s.LoadArgs(), extra) || info == nil || !s.alive() {
		if _, err := s.loadLocked(path, extra, workers); err != nil {
			return nil, err
		}
	}
	return s.request(cmd, params)
}

// Busy reports whether a request (load or tool run) is in progress.
func (s *Server) Busy() bool {
	if s.reqMu.TryLock() {
		s.reqMu.Unlock()
		return false
	}
	return true
}

func (s *Server) alive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.p == nil {
		return false
	}
	select {
	case <-s.exited:
		return false
	default:
		return true
	}
}

// Cancel stops the running request by stopping the worker. The dataset path
// is kept; the next Run reloads it (fast: the peak matrix is cached).
func (s *Server) Cancel() {
	s.mu.Lock()
	p := s.p
	s.cancelled = true
	s.info = nil
	s.mu.Unlock()
	if p != nil {
		p.Stop()
	}
}

// Close stops the worker for good (app shutdown).
func (s *Server) Close() { s.Cancel() }

type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(b []byte) (int, error) { return f(b) }
