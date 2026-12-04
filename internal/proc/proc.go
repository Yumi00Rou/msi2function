// Package proc starts child processes so that the whole tree can be stopped:
// micromamba run -> Rscript -> parallel::mclapply forks (guide §8.4).
//
// macOS/Linux: the child gets its own process group (Setpgid); Stop sends
// SIGTERM to -pgid, then SIGKILL after GracePeriod (proc_unix.go).
// Windows: the child is put in a Job Object; Stop terminates the job
// (proc_windows.go). The exported API is identical on every platform.
package proc

import (
	"errors"
	"os/exec"
	"sync"
	"time"
)

// GracePeriod between the polite and the hard stop.
var GracePeriod = 5 * time.Second

// Process is a started child process (and its descendants).
type Process struct {
	cmd      *exec.Cmd
	done     chan struct{}
	exitCode int
	waitErr  error
	stopOnce sync.Once
	stopped  bool
	mu       sync.Mutex
	plat     platState
}

var (
	regMu    sync.Mutex
	registry = map[*Process]struct{}{}
)

// Start prepares cmd for group control, starts it and begins waiting on it.
// Set cmd.Stdout/Stderr to io.Writers (not pipes) so Wait drains them.
func Start(cmd *exec.Cmd) (*Process, error) {
	prepare(cmd)
	if cmd.WaitDelay == 0 {
		// After the child exits, do not wait forever for grandchildren that
		// still hold stdout/stderr open.
		cmd.WaitDelay = 3 * time.Second
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	p := &Process{cmd: cmd, done: make(chan struct{})}
	if err := afterStart(p); err != nil {
		// Could not attach to a job/group: kill the child and report.
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, err
	}
	regMu.Lock()
	registry[p] = struct{}{}
	regMu.Unlock()
	go func() {
		err := cmd.Wait()
		p.mu.Lock()
		p.waitErr = err
		p.exitCode = exitCodeOf(cmd, err)
		p.mu.Unlock()
		release(p)
		regMu.Lock()
		delete(registry, p)
		regMu.Unlock()
		close(p.done)
	}()
	return p, nil
}

func exitCodeOf(cmd *exec.Cmd, err error) int {
	if cmd.ProcessState != nil {
		return cmd.ProcessState.ExitCode() // -1 when killed by a signal
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode()
	}
	return -1
}

// Pid of the direct child.
func (p *Process) Pid() int { return p.cmd.Process.Pid }

// Done is closed after the process has exited and its output is drained.
func (p *Process) Done() <-chan struct{} { return p.done }

// Wait blocks until exit and returns the exit code (-1 if killed or unknown).
func (p *Process) Wait() (int, error) {
	<-p.done
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.exitCode, p.waitErr
}

// StoppedByUser reports whether Stop was called.
func (p *Process) StoppedByUser() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.stopped
}

// Stop terminates the whole tree: polite signal, then a hard kill after
// GracePeriod. It returns once the process has exited.
func (p *Process) Stop() {
	p.stopOnce.Do(func() {
		p.mu.Lock()
		p.stopped = true
		p.mu.Unlock()
		select {
		case <-p.done:
			return
		default:
		}
		terminate(p)
		select {
		case <-p.done:
			// The leader is gone; make sure no forked worker survives.
			kill(p)
		case <-time.After(GracePeriod):
			kill(p)
			<-p.done
		}
	})
	<-p.done
}

// KillAll stops every live child (OnShutdown).
func KillAll() {
	regMu.Lock()
	ps := make([]*Process, 0, len(registry))
	for p := range registry {
		ps = append(ps, p)
	}
	regMu.Unlock()
	var wg sync.WaitGroup
	for _, p := range ps {
		wg.Add(1)
		go func(p *Process) { defer wg.Done(); p.Stop() }(p)
	}
	wg.Wait()
}

// Live returns the number of running children (for tests and OnBeforeClose).
func Live() int {
	regMu.Lock()
	defer regMu.Unlock()
	return len(registry)
}
