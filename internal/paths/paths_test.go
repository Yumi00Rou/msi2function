package paths

import (
	"runtime"
	"testing"
)

func TestValidateDataRoot(t *testing.T) {
	abs := "/Users/x/MSI2Function"
	spaced := "/Users/x/My Data"
	if runtime.GOOS == "windows" {
		abs, spaced = `C:\MSI2Function`, `C:\My Data`
	}
	if err := ValidateDataRoot(abs); err != nil {
		t.Fatalf("valid root rejected: %v", err)
	}
	for _, bad := range []string{"", "relative/dir", spaced} {
		if ValidateDataRoot(bad) == nil {
			t.Errorf("%q should be rejected", bad)
		}
	}
}

func TestSafeID(t *testing.T) {
	for _, ok := range []string{"liver-demo", "20261203-101500-s1", "p_1"} {
		if !SafeID(ok) {
			t.Errorf("%q should be safe", ok)
		}
	}
	for _, bad := range []string{"", "..", "a/b", `a\b`, "a b", "肝脏"} {
		if SafeID(bad) {
			t.Errorf("%q should be unsafe", bad)
		}
	}
}
