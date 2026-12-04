//go:build darwin

package sysinfo

import (
	"encoding/binary"
	"syscall"
)

// TotalMemory returns physical memory in bytes (sysctl hw.memsize).
func TotalMemory() uint64 {
	s, err := syscall.Sysctl("hw.memsize")
	if err != nil {
		return 0
	}
	b := []byte(s)
	// syscall.Sysctl strips one trailing NUL; pad back to 8 bytes.
	for len(b) < 8 {
		b = append(b, 0)
	}
	return binary.LittleEndian.Uint64(b[:8])
}
