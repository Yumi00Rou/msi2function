//go:build darwin

package proc

import (
	"os/exec"
	"strconv"

	"msi2function/internal/paths"
)

// KeepAwake runs /usr/bin/caffeinate -i -w <pid> so the Mac does not idle-sleep
// while a long job runs. caffeinate exits by itself when pid exits; the
// returned func stops it early.
func KeepAwake(pid int) (stop func()) {
	cmd := exec.Command(paths.Caffeinate, "-i", "-w", strconv.Itoa(pid))
	if err := cmd.Start(); err != nil {
		return func() {}
	}
	go func() { _ = cmd.Wait() }()
	return func() {
		if cmd.ProcessState == nil && cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	}
}

// RemoveQuarantine clears com.apple.quarantine from a directory tree that was
// extracted from a browser-downloaded archive (guide §9).
func RemoveQuarantine(dir string) error {
	return exec.Command(paths.Xattr, "-dr", "com.apple.quarantine", dir).Run()
}
