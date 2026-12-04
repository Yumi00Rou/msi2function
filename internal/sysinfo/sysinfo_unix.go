//go:build unix

package sysinfo

import "syscall"

// FreeBytes returns the bytes available to an unprivileged user on the
// volume holding path.
func FreeBytes(path string) (uint64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, err
	}
	return uint64(st.Bavail) * uint64(st.Bsize), nil
}
