package runner

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A header-only TSV (no spectral hits) must still send "rows": [] — a missing
// rows field blanked the whole UI (2026-12-08).
func TestReadTableHeaderOnly(t *testing.T) {
	p := filepath.Join(t.TempDir(), "spectral_hits.tsv")
	if err := os.WriteFile(p, []byte("cluster_id\tanchor_mz\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	res := &Result{Name: "spectral_hits.tsv", Kind: "table"}
	if err := readTable(p, "\t", res); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(res)
	if !strings.Contains(string(b), `"rows":[]`) || !strings.Contains(string(b), `"total":0`) {
		t.Fatalf("want rows [] and total 0, got %s", b)
	}
}
