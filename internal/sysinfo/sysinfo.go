// Package sysinfo answers two questions the UI needs: how much memory the
// machine has (Env) and how much disk space is free (import check).
package sysinfo

import (
	"os"
	"path/filepath"
)

// FreeBytesNearest walks up from path to the first existing directory and
// returns its free space, so the check works before the target dir exists.
func FreeBytesNearest(path string) (uint64, error) {
	p := path
	for {
		if _, err := os.Stat(p); err == nil {
			return FreeBytes(p)
		}
		parent := filepath.Dir(p)
		if parent == p {
			return FreeBytes(path)
		}
		p = parent
	}
}
