//go:build windows

package sysinfo

import "golang.org/x/sys/windows"

// DiskSpace returns the total size and the free bytes of the volume holding path.
func DiskSpace(path string) (total, free uint64, err error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, 0, err
	}
	var avail, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(p, &avail, &total, &totalFree); err != nil {
		return 0, 0, err
	}
	return total, totalFree, nil
}
