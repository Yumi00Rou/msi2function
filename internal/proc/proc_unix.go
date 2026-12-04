//go:build unix

package proc

import (
	"os/exec"
	"syscall"
)

type platState struct{ pgid int }

func prepare(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
}

func afterStart(p *Process) error {
	p.plat.pgid = p.cmd.Process.Pid // Setpgid with Pgid=0 => pgid == pid
	return nil
}

func terminate(p *Process) { _ = syscall.Kill(-p.plat.pgid, syscall.SIGTERM) }

func kill(p *Process) { _ = syscall.Kill(-p.plat.pgid, syscall.SIGKILL) }

func release(p *Process) {}
