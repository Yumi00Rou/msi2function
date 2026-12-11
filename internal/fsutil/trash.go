package fsutil

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// ErrNoTrash means this system has no recycle bin we can use.
var ErrNoTrash = errors.New("no recycle bin on this system")

// MoveToTrash moves path (a file or a folder) to the system recycle bin /
// Trash, so the user can still restore it from there.
func MoveToTrash(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err != nil {
		return err
	}
	return moveToTrash(abs)
}

// moveInto renames src into dir, adding " 2", " 3"… when the name is taken.
func moveInto(src, dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	base := filepath.Base(src)
	dst := filepath.Join(dir, base)
	for i := 2; Exists(dst); i++ {
		dst = filepath.Join(dir, fmt.Sprintf("%s %d", base, i))
		if i > 999 {
			dst = filepath.Join(dir, fmt.Sprintf("%s %d", base, time.Now().UnixNano()))
			break
		}
	}
	return dst, os.Rename(src, dst)
}
