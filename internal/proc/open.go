package proc

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

// OpenFolder shows dir in the system file manager (Explorer, Finder, or
// xdg-open on Linux). It does not wait: explorer.exe exits with 1 even on success.
func OpenFolder(dir string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		exe := "explorer.exe"
		if root := os.Getenv("SystemRoot"); root != "" {
			exe = filepath.Join(root, "explorer.exe")
		}
		cmd = exec.Command(exe, filepath.Clean(dir))
	case "darwin":
		cmd = exec.Command("/usr/bin/open", dir)
	default:
		cmd = exec.Command("xdg-open", dir)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
