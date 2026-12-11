package fsutil

import (
	"os"
	"path/filepath"
	"testing"
)

// TestMoveToTrashManual really uses the recycle bin; run with TRASH_IT=1.
func TestMoveToTrashManual(t *testing.T) {
	if os.Getenv("TRASH_IT") == "" {
		t.Skip("set TRASH_IT=1 (puts a small folder into the recycle bin)")
	}
	d := filepath.Join(t.TempDir(), "SpatialMetabo trash check")
	_ = os.MkdirAll(filepath.Join(d, "sub"), 0o755)
	_ = os.WriteFile(filepath.Join(d, "sub", "a.txt"), []byte("x"), 0o644)
	if err := MoveToTrash(d); err != nil {
		t.Fatal(err)
	}
	if Exists(d) {
		t.Fatal("still there")
	}
}
