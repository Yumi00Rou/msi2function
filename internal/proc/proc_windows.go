//go:build windows

package proc

import (
	"os/exec"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// platState holds the Job Object that contains the child and its descendants.
// Children started before AssignProcessToJobObject returns could escape the
// job; micromamba spawns R only after start-up, so the window is tiny.
// TODO(windows): start suspended and resume after assignment to close the gap.
type platState struct {
	mu  sync.Mutex
	job windows.Handle
}

func prepare(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP
}

func afterStart(p *Process) error {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(job)
		return err
	}
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(p.cmd.Process.Pid))
	if err != nil {
		windows.CloseHandle(job)
		return err
	}
	defer windows.CloseHandle(h)
	if err := windows.AssignProcessToJobObject(job, h); err != nil {
		windows.CloseHandle(job)
		return err
	}
	p.plat.mu.Lock()
	p.plat.job = job
	p.plat.mu.Unlock()
	return nil
}

// terminate: Windows has no reliable polite signal for console-less children,
// so the polite step is the same as the hard one.
func terminate(p *Process) { kill(p) }

func kill(p *Process) {
	p.plat.mu.Lock()
	defer p.plat.mu.Unlock()
	if p.plat.job != 0 {
		_ = windows.TerminateJobObject(p.plat.job, 1)
	}
}

func release(p *Process) {
	p.plat.mu.Lock()
	defer p.plat.mu.Unlock()
	if p.plat.job != 0 {
		// KILL_ON_JOB_CLOSE also reaps any descendant left behind.
		windows.CloseHandle(p.plat.job)
		p.plat.job = 0
	}
}
