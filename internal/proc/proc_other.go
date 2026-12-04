//go:build !darwin

package proc

// KeepAwake is a no-op outside macOS.
// TODO(windows): SetThreadExecutionState(ES_CONTINUOUS|ES_SYSTEM_REQUIRED) on a
// locked OS thread for the duration of the job.
func KeepAwake(pid int) (stop func()) { return func() {} }

// RemoveQuarantine is macOS-only; nothing to do elsewhere.
func RemoveQuarantine(dir string) error { return nil }
