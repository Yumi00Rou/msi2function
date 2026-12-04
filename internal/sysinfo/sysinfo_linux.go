//go:build linux

package sysinfo

import "syscall"

// TotalMemory returns physical memory in bytes.
func TotalMemory() uint64 {
	var info syscall.Sysinfo_t
	if err := syscall.Sysinfo(&info); err != nil {
		return 0
	}
	return uint64(info.Totalram) * uint64(info.Unit)
}
