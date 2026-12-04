//go:build unix

package proc

import "syscall"

func alive(pid int) bool {
	// Kill(pid, 0) succeeds for live processes and for zombies we did not
	// reap; the grandchild is reparented to init, which reaps it.
	return syscall.Kill(pid, 0) == nil
}
