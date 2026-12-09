package tools

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"msi2function/internal/events"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/settings"
)

type entry struct{ name, body string }

func makeTarGz(t *testing.T, path string, entries []entry) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		if strings.HasSuffix(e.name, "/") {
			tw.WriteHeader(&tar.Header{Name: e.name, Typeflag: tar.TypeDir, Mode: 0o755})
			continue
		}
		tw.WriteHeader(&tar.Header{Name: e.name, Typeflag: tar.TypeReg, Mode: 0o644, Size: int64(len(e.body))})
		tw.Write([]byte(e.body))
	}
	tw.Close()
	gz.Close()
	f.Close()
}

func sum(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:]) }

// refPack builds a tiny msidataset-reference-<ver>.tar.gz; tamper changes one
// byte of a file after the manifest was written.
func refPack(t *testing.T, dir, ver string, tamper bool) string {
	name := "msidataset-reference-" + ver
	files := map[string]string{
		"reference_lock.yaml":               "resources: {}\n",
		"vector_library/meta.json":          `{"dim":1024}`,
		"spectral_libraries/lipidblast.rds": "RDS",
		"ms1_library/matching_config.yaml":  "ion_mode: negative\n",
		"pathways/hmdb_pathways.tsv":        "id\tpathway\n",
		"pathways/hmdb_reactome.tsv":        "id\treactome\n",
	}
	var manifest strings.Builder
	manifest.WriteString("path\tsha256\tbytes\trole\tsource\n")
	var es []entry
	for p, body := range files {
		fmt.Fprintf(&manifest, "%s\t%s\t%d\tlock\t/srv/%s\n", p, sum(body), len(body), p)
		if tamper && p == "spectral_libraries/lipidblast.rds" {
			body = "RDX"
		}
		es = append(es, entry{name + "/" + p, body})
	}
	es = append(es,
		entry{name + "/MANIFEST.tsv", manifest.String()},
		entry{name + "/PACKAGE.json", `{"name":"` + name + `","version":"` + ver + `","negative_complete":true,"positive_included":false}`})
	out := filepath.Join(dir, name+".tar.gz")
	makeTarGz(t, out, es)
	return out
}

func newManager(t *testing.T, source string) (*Manager, *events.Recorder) {
	root := t.TempDir()
	rec := &events.Recorder{}
	m := NewManager(paths.Layout{Root: root}, rec, func() settings.Settings {
		s := settings.Defaults()
		s.ReferenceSource = source
		return s
	})
	m.Bundled = t.TempDir()
	return m, rec
}

func waitDone(rec *events.Recorder) events.ToolDonePayload {
	for {
		if d := rec.Named(events.ToolDone); len(d) > 0 {
			return d[0].(events.ToolDonePayload)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestInstallRefFromLocalFile(t *testing.T) {
	pack := refPack(t, t.TempDir(), "2026.12", false)
	m, rec := newManager(t, pack)
	if err := m.Install(IDRef); err != nil {
		t.Fatal(err)
	}
	done := waitDone(rec)
	if !done.OK {
		t.Fatalf("install failed: %s", done.Error)
	}
	st := m.Ref()
	if st == nil || st.Version != "2026.12" || filepath.Base(st.Root) != "msidataset-reference-2026.12" {
		t.Fatalf("state = %+v", st)
	}
	phases := map[string]bool{}
	for _, p := range rec.Named(events.ToolProgress) {
		phases[p.(events.ToolProgressPayload).Phase] = true
	}
	for _, ph := range []string{PhaseDownload, PhaseExtract, PhaseVerify, PhaseTrial} {
		if !phases[ph] {
			t.Errorf("phase %s not reported", ph)
		}
	}
	list := m.List()
	if !list[1].Installed || list[1].Bytes == 0 {
		t.Errorf("list = %+v", list[1])
	}
	if err := m.Uninstall(IDRef); err != nil {
		t.Fatal(err)
	}
	if m.Ref() != nil || fsutil.Exists(filepath.Join(m.Layout.Reference(), "2026.12")) {
		t.Error("uninstall left files")
	}
}

func TestInstallRefTamperedFails(t *testing.T) {
	pack := refPack(t, t.TempDir(), "2026.12", true)
	m, rec := newManager(t, pack)
	m.Install(IDRef)
	done := waitDone(rec)
	if done.OK || !strings.Contains(done.Error, "校验失败") || !strings.Contains(done.Error, "lipidblast.rds") {
		t.Fatalf("tampered pack must fail verification, got %+v", done)
	}
	if m.Ref() != nil || fsutil.Exists(filepath.Join(m.Layout.Reference(), "2026.12")) {
		t.Error("failed install left files")
	}
}

func TestInstallRefNoSource(t *testing.T) {
	m, rec := newManager(t, "")
	os.Unsetenv(EnvRefSource)
	m.Install(IDRef)
	if d := waitDone(rec); d.OK || !strings.Contains(d.Error, "下载地址") {
		t.Errorf("got %+v", d)
	}
}

func TestExtractRejectsTraversal(t *testing.T) {
	dir := t.TempDir()
	bad := filepath.Join(dir, "bad.tar.gz")
	makeTarGz(t, bad, []entry{{"../evil.txt", "x"}})
	if err := ExtractTarGz(context.Background(), bad, filepath.Join(dir, "out"), nil); err == nil {
		t.Error("../ entry must be rejected")
	}
	if fsutil.Exists(filepath.Join(dir, "evil.txt")) {
		t.Error("file escaped the target directory")
	}
}

func TestVendorOrderAndMsiUnsupported(t *testing.T) {
	dir := t.TempDir()
	for _, n := range []string{"msidataset_0.2.1.9001.tar.gz", "massdataset_0.99.3.tar.gz"} {
		os.WriteFile(filepath.Join(dir, n), nil, 0o644)
	}
	got, err := vendorTarballs(dir)
	if err != nil || filepath.Base(got[0]) != "massdataset_0.99.3.tar.gz" {
		t.Errorf("order = %v %v", got, err)
	}
	m, _ := newManager(t, "")
	if err := m.Install(IDMsi); err == nil {
		t.Error("msi without a lock file for this platform must be refused")
	}
	if l := m.List(); l[0].Supported {
		t.Errorf("msi should be unsupported without lock: %+v", l[0])
	}
}

func TestNeedsUpdateAndBundledVersion(t *testing.T) {
	if !NeedsUpdate("msidataset 0.2.1.9000", "0.2.1.9001") || NeedsUpdate("msidataset 0.2.1.9001", "0.2.1.9001") || NeedsUpdate("msidataset 0.2.1.9001", "") {
		t.Fatal("NeedsUpdate")
	}
	m := &Manager{Bundled: filepath.Join("..", "..", "tools")}
	if v := m.BundledVersion(); v != "0.2.1.9001" {
		t.Fatalf("BundledVersion = %q", v)
	}
}
