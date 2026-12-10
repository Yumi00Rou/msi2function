package importer

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, path, content string) string {
	t.Helper()
	os.MkdirAll(filepath.Dir(path), 0o755)
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestFindPair(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "原始 数据")
	imz := write(t, filepath.Join(dir, "liver 1.imzML"), "<xml/>")
	ibd := write(t, filepath.Join(dir, "liver 1.IBD"), "0123456789")
	write(t, filepath.Join(dir, "liver 2.imzML"), "<xml/>")

	a, b, err := FindPair(imz)
	if err != nil || a != imz || b != ibd {
		t.Fatalf("FindPair = %q %q %v", a, b, err)
	}
	// selecting the .ibd works too
	if a, _, err := FindPair(ibd); err != nil || a != imz {
		t.Errorf("from ibd: %q %v", a, err)
	}
	if _, _, err := FindPair(filepath.Join(dir, "liver 2.imzML")); err == nil || !strings.Contains(err.Error(), ".ibd") {
		t.Errorf("missing ibd must fail with a hint, got %v", err)
	}
	src, err := Inspect(imz)
	if err != nil || src.Format != "imzml" || src.Bytes != 16 {
		t.Fatalf("Inspect = %+v %v", src, err)
	}
	if n := DestNames(src); n[0] != "liver 1.imzML" || n[1] != "liver 1.ibd" {
		t.Errorf("dest names = %v (suffix must be normalised to .ibd)", n)
	}
	if _, err := Inspect(write(t, filepath.Join(dir, "x.mzML"), "")); err == nil {
		t.Error("mzML must be rejected")
	}
}

func TestCopyProgressAndCancel(t *testing.T) {
	dir := t.TempDir()
	imz := write(t, filepath.Join(dir, "s.imzML"), strings.Repeat("a", 1000))
	write(t, filepath.Join(dir, "s.ibd"), strings.Repeat("b", 9<<20))
	src, _ := Inspect(imz)
	dst := filepath.Join(dir, "proj", "data")

	var last, total int64
	calls := 0
	files, err := Copy(context.Background(), src, dst, func(c, tt int64) { last, total = c, tt; calls++ })
	if err != nil {
		t.Fatal(err)
	}
	if last != src.Bytes || total != src.Bytes || calls < 3 {
		t.Errorf("progress last=%d total=%d calls=%d", last, total, calls)
	}
	if len(files) != 2 || filepath.Base(files[1]) != "s.ibd" {
		t.Errorf("files = %v", files)
	}
	st, _ := os.Stat(files[1])
	if st.Size() != 9<<20 {
		t.Errorf("size = %d", st.Size())
	}

	ctx, cancel := context.WithCancel(context.Background())
	dst2 := filepath.Join(dir, "proj2", "data")
	_, err = Copy(ctx, src, dst2, func(c, _ int64) {
		if c > 2000 {
			cancel()
		}
	})
	if err == nil {
		t.Fatal("cancelled copy must fail")
	}
	ents, _ := os.ReadDir(dst2)
	if len(ents) != 0 {
		t.Errorf("partial files left behind: %v", ents)
	}
}

func TestCheckSpace(t *testing.T) {
	if _, _, err := CheckSpace(t.TempDir(), 1024); err != nil {
		t.Errorf("1 KiB should fit: %v", err)
	}
	if _, _, err := CheckSpace(t.TempDir(), 1<<62); err == nil {
		t.Error("4 EiB should not fit")
	}
}

func TestValidateLabels(t *testing.T) {
	dir := t.TempDir()
	good := write(t, filepath.Join(dir, "labels.tsv"),
		BOM+"x\ty\tregion\textra\r\n1\t1\tperiportal\tq\r\n2\t1\tperiportal\tq\r\n1\t2\t\"pericentral\"\tq\r\n2\t2\tVESSEL\tq\r\n\r\n")
	res, err := ValidateLabels(good, 0)
	if err != nil {
		t.Fatal(err)
	}
	if res.Rows != 4 || len(res.Regions) != 3 || res.Regions[0].Name != "periportal" || res.Regions[0].Pixels != 2 || res.Regions[1].Name != "pericentral" {
		t.Errorf("res = %+v", res)
	}
	if _, err := ValidateLabels(good, 5); err == nil {
		t.Error("pixel count mismatch must fail")
	}
	if _, err := ValidateLabels(good, 4); err != nil {
		t.Errorf("matching count: %v", err)
	}
	// reordered columns, float coordinates
	if r, err := ValidateLabels(write(t, filepath.Join(dir, "b.tsv"), "Region\tY\tX\na\t1.0\t1\nb\t2\t1\n"), 0); err != nil || r.Rows != 2 {
		t.Errorf("reordered: %+v %v", r, err)
	}
	bad := map[string]string{
		"missing col": "x\ty\tlabel\n1\t1\ta\n",
		"comma sep":   "x,y,region\n1,1,a\n",
		"non-int":     "x\ty\tregion\n1.5\t1\ta\n",
		"empty name":  "x\ty\tregion\n1\t1\t \n",
		"duplicate":   "x\ty\tregion\n1\t1\ta\n1\t1\tb\n",
		"short row":   "x\ty\tregion\n1\t1\n",
		"header only": "x\ty\tregion\n",
		"empty":       "",
	}
	for name, content := range bad {
		if _, err := ValidateLabels(write(t, filepath.Join(dir, "bad.tsv"), content), 0); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}

func TestImzMLPolarity(t *testing.T) {
	dir := t.TempDir()
	for name, c := range map[string]struct{ body, want string }{
		"neg.imzML":   {`<referenceableParamGroup id="spectrum1"><cvParam cvRef="MS" accession="MS:1000129" name="negative scan" value=""/></referenceableParamGroup>`, "negative"},
		"pos.imzML":   {`<cvParam cvRef="MS" accession="MS:1000130" name="positive scan" value=""/>`, "positive"},
		"none.imzML":  {`<cvParam cvRef="MS" accession="MS:1000579" name="MS1 spectrum" value=""/>`, ""},
		"mixed.imzML": {`accession="MS:1000129" accession="MS:1000130"`, ""},
	} {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(`<?xml version="1.0"?><mzML>`+c.body+`</mzML>`), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := ImzMLPolarity(p); got != c.want {
			t.Errorf("%s: %q, want %q", name, got, c.want)
		}
	}
	if ImzMLPolarity(filepath.Join(dir, "missing.imzML")) != "" {
		t.Error("missing file should give no polarity")
	}
}
