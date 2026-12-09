//go:build unix

package sysinfo

import "syscall"

// DiskSpace returns the total size and the free bytes of the volume holding path.
func DiskSpace(path string) (total, free uint64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	return uint64(st.Blocks) * uint64(st.Bsize), uint64(st.Bfree) * uint64(st.Bsize), nil
}
