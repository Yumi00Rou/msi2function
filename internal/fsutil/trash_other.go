//go:build !windows

package fsutil

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

// moveToTrash: macOS ~/.Trash (same as Finder for files on the startup disk);
// elsewhere the freedesktop.org trash (~/.local/share/Trash) with its .trashinfo.
func moveToTrash(abs string) error {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ErrNoTrash
	}
	if runtime.GOOS == "darwin" {
		_, err := moveInto(abs, filepath.Join(home, ".Trash"))
		return err
	}
	base := filepath.Join(home, ".local", "share", "Trash")
	if x := os.Getenv("XDG_DATA_HOME"); x != "" {
		base = filepath.Join(x, "Trash")
	}
	dst, err := moveInto(abs, filepath.Join(base, "files"))
	if err != nil {
		return err
	}
	info := fmt.Sprintf("[Trash Info]\nPath=%s\nDeletionDate=%s\n",
		(&url.URL{Path: abs}).EscapedPath(), time.Now().Format("2006-01-02T15:04:05"))
	_ = os.MkdirAll(filepath.Join(base, "info"), 0o700)
	return os.WriteFile(filepath.Join(base, "info", filepath.Base(dst)+".trashinfo"), []byte(info), 0o600)
}
