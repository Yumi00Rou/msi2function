//go:build windows

package fsutil

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

// shFileOpStruct is SHFILEOPSTRUCTW (shellapi.h).
type shFileOpStruct struct {
	hwnd                  uintptr
	wFunc                 uint32
	pFrom                 *uint16
	pTo                   *uint16
	fFlags                uint16
	fAnyOperationsAborted int32
	hNameMappings         uintptr
	lpszProgressTitle     *uint16
}

const (
	foDelete          = 0x0003
	fofSilent         = 0x0004
	fofNoConfirmation = 0x0010
	fofAllowUndo      = 0x0040
	fofNoErrorUI      = 0x0400
	fofNoConfirmMkdir = 0x0200
)

var procSHFileOperationW = windows.NewLazySystemDLL("shell32.dll").NewProc("SHFileOperationW")

// moveToTrash sends abs to the Recycle Bin (FOF_ALLOWUNDO), without dialogs.
func moveToTrash(abs string) error {
	from, err := windows.UTF16FromString(abs)
	if err != nil {
		return err
	}
	from = append(from, 0) // pFrom is a double-NUL-terminated list
	op := shFileOpStruct{
		wFunc:  foDelete,
		pFrom:  &from[0],
		fFlags: fofAllowUndo | fofNoConfirmation | fofSilent | fofNoErrorUI | fofNoConfirmMkdir,
	}
	r, _, _ := procSHFileOperationW.Call(uintptr(unsafe.Pointer(&op)))
	if r != 0 {
		return fmt.Errorf("SHFileOperation failed: 0x%x", r)
	}
	if op.fAnyOperationsAborted != 0 {
		return fmt.Errorf("moving to the Recycle Bin was cancelled")
	}
	return nil
}
