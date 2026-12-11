package regions

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/image/tiff"

	"msi2function/internal/apperr"
	"msi2function/internal/project"
)

func TestReadImzMLDemo(t *testing.T) {
	path := filepath.Join("..", "..", "demo_data", "demo_data_tools", "kidney_tools.imzML")
	if _, err := os.Stat(path); err != nil {
		t.Skip("demo data not present:", err)
	}
	c, err := ReadImzML(path)
	if err != nil {
		t.Fatal(err)
	}
	g := c.Grid()
	if g.Pixels != 1775 || g.Width != 57 || g.Height != 41 || g.XMin != 3 || g.YMin != 3 {
		t.Fatalf("grid = %+v, want 1775 pixels, 57×41, xmin 3, ymin 3", g)
	}
	if c.X[0] != 25 || c.Y[0] != 3 { // first spectrum: position x 25, y " 3"
		t.Errorf("first pixel = (%d, %d)", c.X[0], c.Y[0])
	}
	// The cache returns the same coordinates.
	cache := filepath.Join(t.TempDir(), "coords.json")
	c2, err := Load(path, "imzml", cache)
	if err != nil || len(c2.X) != 1775 {
		t.Fatalf("Load: %v", err)
	}
	if _, err := os.Stat(cache); err != nil {
		t.Errorf("cache file not written: %v", err)
	}
}

const miniImzML = `<?xml version="1.0" encoding="ISO-8859-1"?>
<mzML xmlns="http://psi.hupo.org/ms/mzml">
  <referenceableParamGroupList count="2">
    <referenceableParamGroup id="spectrum1">
      <cvParam cvRef="MS" accession="MS:1000579" name="MS1 spectrum"/>
    </referenceableParamGroup>
    <referenceableParamGroup id="row7">
      <cvParam cvRef="IMS" accession="IMS:1000051" name="position y" value="7"/>
    </referenceableParamGroup>
  </referenceableParamGroupList>
  <!-- a comment with <spectrum> and > inside -->
  <run><spectrumList count="3">
    <spectrum id="s1" index="0"><referenceableParamGroupRef ref="spectrum1"/>
      <scanList><scan><cvParam accession="IMS:1000050" value="10"/><cvParam accession="IMS:1000051" value=" 5"/></scan></scanList>
    </spectrum>
    <spectrum id="s2" index="1"><referenceableParamGroupRef ref="row7"/>
      <scanList><scan><cvParam cvRef="IMS" accession='IMS:1000050' name="position x" value="12"/></scan></scanList>
    </spectrum>
    <spectrum id="s3" index="2">
      <scanList><scan>
        <cvParam
           accession="IMS:1000050" value="11"/>
        <cvParam accession="IMS:1000051" value="6"/></scan></scanList>
    </spectrum>
  </spectrumList></run>
</mzML>`

func TestReadImzMLParamGroups(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mini.imzML")
	if err := os.WriteFile(path, []byte(miniImzML), 0o644); err != nil {
		t.Fatal(err)
	}
	c, err := ReadImzML(path)
	if err != nil {
		t.Fatal(err)
	}
	want := [][2]int{{10, 5}, {12, 7}, {11, 6}}
	if len(c.X) != 3 {
		t.Fatalf("pixels = %d", len(c.X))
	}
	for i, w := range want {
		if c.X[i] != w[0] || c.Y[i] != w[1] {
			t.Errorf("pixel %d = (%d, %d), want %v", i, c.X[i], c.Y[i], w)
		}
	}
	if g := c.Grid(); g.Width != 3 || g.Height != 3 || g.XMin != 10 || g.YMin != 5 {
		t.Errorf("grid = %+v", g)
	}
}

func TestReadPixelCSV(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pixels.csv")
	if err := os.WriteFile(path, []byte("x,y,tic,100.1\n1,1,5,2\n2,1,5,3\r\n1,2,4,1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	c, err := ReadPixelCSV(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.X) != 3 || c.X[2] != 1 || c.Y[2] != 2 || c.Width != 2 || c.Height != 2 {
		t.Fatalf("coords = %+v", c)
	}
}

// grid3x2 is a full 3 × 2 grid at x 5..7, y 2..3 minus (7, 3): 5 data pixels.
func grid3x2() *Coords {
	c := &Coords{X: []int{5, 6, 7, 5, 6}, Y: []int{2, 2, 2, 3, 3}}
	if err := c.finish(); err != nil {
		panic(err)
	}
	return c
}

func write(t *testing.T, name, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func msg(err error) string { return apperr.MessageOf(err) }

func TestReadLabelTable(t *testing.T) {
	c := grid3x2()
	for name, content := range map[string]string{
		"tab.tsv":   "x\ty\tlabel\n5\t2\tcortex\n6\t2\tcortex\n7\t2\tmedulla\n5\t3\tunassigned\n",
		"comma.csv": "\uFEFFX,Y,Region,extra\n5,2,cortex,a\n6,2,cortex,b\n7,2,medulla,c\n",
		"semi.csv":  "region;x;y\ncortex;5;2\ncortex;6.0;2\nmedulla;7;2\n",
	} {
		a, err := ReadLabelTable(write(t, name, content), c)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		rs, un := a.Regions()
		if len(rs) != 2 || rs[0].Name != "cortex" || rs[0].Pixels != 2 || rs[0].LabelID != 1 || rs[1].Name != "medulla" || rs[1].Color == "" {
			t.Errorf("%s: regions = %+v", name, rs)
		}
		if un != 2 { // (5,3) unassigned or missing, (6,3) missing
			t.Errorf("%s: unassigned = %d, want 2", name, un)
		}
	}
	// Coordinates outside the data: count and first example.
	_, err := ReadLabelTable(write(t, "out.tsv", "x\ty\tregion\n5\t2\ta\n9\t9\tb\n10\t9\tb\n"), c)
	if err == nil || !strings.Contains(msg(err), "2 个坐标不在数据中（例如 x=9, y=9）") {
		t.Errorf("outside: %v", err)
	}
	if en := apperr.English(msg(err)); !strings.HasPrefix(en, "2 coordinates are not in the data (for example x=9, y=9)") {
		t.Errorf("English: %q", en)
	}
	if _, err := ReadLabelTable(write(t, "dup.tsv", "x\ty\tregion\n5\t2\ta\n5\t2\tb\n"), c); err == nil {
		t.Error("duplicate accepted")
	}
	if _, err := ReadLabelTable(write(t, "nocol.tsv", "x\ty\tname\n5\t2\ta\n"), c); err == nil || !strings.Contains(msg(err), "label") {
		t.Errorf("missing label column: %v", err)
	}
}

func saveImage(t *testing.T, name string, img image.Image) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if strings.HasSuffix(name, ".png") {
		err = png.Encode(f, img)
	} else {
		err = tiff.Encode(f, img, nil)
	}
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestReadLabelImage(t *testing.T) {
	c := grid3x2()
	// Grey 8-bit PNG: row 0 = y 2.
	g := image.NewGray(image.Rect(0, 0, 3, 2))
	g.SetGray(0, 0, color.Gray{Y: 3})
	g.SetGray(1, 0, color.Gray{Y: 3})
	g.SetGray(2, 0, color.Gray{Y: 1})
	g.SetGray(0, 1, color.Gray{Y: 0})
	g.SetGray(1, 1, color.Gray{Y: 1})
	g.SetGray(2, 1, color.Gray{Y: 9}) // not a data pixel
	a, err := ReadLabelImage(saveImage(t, "grey.png", g), c)
	if err != nil {
		t.Fatal(err)
	}
	rs, un := a.Regions()
	if len(rs) != 2 || rs[0].Name != "label_1" || rs[0].Pixels != 2 || rs[1].Name != "label_3" || rs[1].Pixels != 2 || un != 1 {
		t.Errorf("grey: %+v unassigned %d", rs, un)
	}
	if a.Labels[0] != "label_3" || a.Labels[3] != "" {
		t.Errorf("grey labels = %q", a.Labels)
	}
	// 16-bit TIFF.
	g16 := image.NewGray16(image.Rect(0, 0, 3, 2))
	g16.SetGray16(0, 0, color.Gray16{Y: 1000})
	g16.SetGray16(1, 1, color.Gray16{Y: 2})
	a, err = ReadLabelImage(saveImage(t, "g16.tif", g16), c)
	if err != nil {
		t.Fatal(err)
	}
	if rs, un := a.Regions(); len(rs) != 2 || rs[0].Name != "label_2" || rs[1].Name != "label_1000" || un != 3 {
		t.Errorf("tiff16: %+v %d", rs, un)
	}
	// RGB: every colour is a label, black is unassigned, colours are kept.
	rgb := image.NewNRGBA(image.Rect(0, 0, 3, 2))
	red, blue := color.NRGBA{255, 0, 0, 255}, color.NRGBA{0, 0, 255, 255}
	rgb.Set(0, 0, blue)
	rgb.Set(1, 0, red)
	rgb.Set(2, 0, red)
	rgb.Set(0, 1, color.NRGBA{0, 0, 0, 255})
	rgb.Set(1, 1, blue)
	a, err = ReadLabelImage(saveImage(t, "rgb.png", rgb), c)
	if err != nil {
		t.Fatal(err)
	}
	if rs, un := a.Regions(); len(rs) != 2 || rs[0].Name != "label_1" || rs[0].Color != "#0000FF" || rs[0].Pixels != 2 || rs[1].Color != "#FF0000" || un != 1 {
		t.Errorf("rgb: %+v %d", rs, un)
	}
	// Palette PNG: index = label, palette colour = region colour.
	pal := image.NewPaletted(image.Rect(0, 0, 3, 2), color.Palette{color.Black, color.NRGBA{0, 200, 0, 255}, color.NRGBA{200, 0, 200, 255}})
	pal.SetColorIndex(0, 0, 2)
	pal.SetColorIndex(1, 0, 1)
	a, err = ReadLabelImage(saveImage(t, "pal.png", pal), c)
	if err != nil {
		t.Fatal(err)
	}
	if rs, _ := a.Regions(); len(rs) != 2 || rs[0].Name != "label_1" || rs[0].Color != "#00C800" {
		t.Errorf("palette: %+v", rs)
	}
	// Size mismatch names both sizes.
	_, err = ReadLabelImage(saveImage(t, "big.png", image.NewGray(image.Rect(0, 0, 4, 2))), c)
	if err == nil || !strings.HasPrefix(msg(err), "标签图 4×2，数据 3×2") {
		t.Fatalf("size: %v", err)
	}
	if en := apperr.English(msg(err)); !strings.HasPrefix(en, "The label image is 4×2 and the data is 3×2") {
		t.Errorf("English: %q", en)
	}
}

func TestFromClasses(t *testing.T) {
	c := grid3x2()
	i := func(v int) *int { return &v }
	classes := []*int{i(0), i(0), i(1), i(1), nil, nil}
	a, err := FromClasses(c, 3, 2, 2, classes)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(a.Labels, ",") != "cluster_1,cluster_1,cluster_2,cluster_2," {
		t.Errorf("labels = %q", a.Labels)
	}
	if rs, un := a.Regions(); len(rs) != 2 || rs[1].Color != project.Palette[1] || un != 1 {
		t.Errorf("regions %+v %d", rs, un)
	}
	if _, err := FromClasses(c, 4, 2, 2, make([]*int, 8)); err == nil {
		t.Error("grid mismatch accepted")
	}
}

func TestApplyEdits(t *testing.T) {
	raw := []project.Region{{Name: "a", Pixels: 1}, {Name: "b", Pixels: 2}, {Name: "c", Pixels: 3}, {Name: "d", Pixels: 4}}
	edits := []project.RegionEdit{
		{Op: "rename", From: []string{"a"}, To: "cortex"},
		{Op: "merge", From: []string{"c", "b"}, To: "medulla"},
		{Op: "rename", From: []string{"medulla"}, To: "inner"},
	}
	final, mapping, err := ApplyEdits(raw, edits)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, r := range final {
		got = append(got, r.Name)
	}
	// The merged region takes the place, id and colour of its first member (c).
	if strings.Join(got, ",") != "cortex,inner,d" || final[1].Pixels != 5 || final[1].LabelID != 3 || final[1].Color != project.Palette[2] {
		t.Errorf("final = %+v", final)
	}
	if mapping["a"] != "cortex" || mapping["b"] != "inner" || mapping["c"] != "inner" || mapping["d"] != "d" {
		t.Errorf("mapping = %v", mapping)
	}
	bad := [][]project.RegionEdit{
		{{Op: "rename", From: []string{"x"}, To: "y"}},
		{{Op: "rename", From: []string{"a"}, To: "b"}},
		{{Op: "rename", From: []string{"a"}, To: "Unassigned"}},
		{{Op: "merge", From: []string{"a"}, To: "z"}},
		{{Op: "merge", From: []string{"a", "b"}, To: "c"}},
		{{Op: "split", From: []string{"a"}, To: "z"}},
	}
	for _, e := range bad {
		if _, _, err := ApplyEdits(raw, e); err == nil {
			t.Errorf("accepted %+v", e)
		}
	}
	// Merging into one of the members' names is allowed.
	if final, _, err := ApplyEdits(raw, []project.RegionEdit{{Op: "merge", From: []string{"a", "b"}, To: "b"}}); err != nil || len(final) != 3 || final[0].Name != "b" {
		t.Errorf("merge into member: %+v %v", final, err)
	}
}

func TestReconcileS2AndRemap(t *testing.T) {
	raw := []project.Region{{Name: "a"}, {Name: "b"}, {Name: "c"}}
	_, before, _ := ApplyEdits(raw, nil)
	final, after, _ := ApplyEdits(raw, []project.RegionEdit{{Op: "rename", From: []string{"a"}, To: "cortex"}, {Op: "merge", From: []string{"b", "c"}, To: "rest"}})
	s2 := ReconcileS2(&project.S2Params{Reference: "a", Comparison: "b", Exclude: []string{"c"}}, before, after, final)
	// a was renamed, b and c merged: c now is the comparison region itself, so it leaves the exclude list.
	if s2.Reference != "cortex" || s2.Comparison != "rest" || len(s2.Exclude) != 0 {
		t.Errorf("s2 = %+v", s2)
	}
	// Undo (drop the edits): the old names come back where they map uniquely.
	back := ReconcileS2(&project.S2Params{Reference: "cortex", Comparison: "rest"}, after, before, project.WithDefaults(raw))
	if back.Reference != "a" || back.Comparison != "" { // "rest" splits into b and c again
		t.Errorf("undo s2 = %+v", back)
	}

	dir := t.TempDir()
	src := filepath.Join(dir, "raw.tsv")
	c := grid3x2()
	if err := WriteLabels(src, c, []string{"a", "b", "c", "", "a"}); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(dir, "labels.tsv")
	if err := RemapLabels(src, dst, after); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(dst)
	want := "x\ty\tregion\n5\t2\tcortex\n6\t2\trest\n7\t2\trest\n5\t3\tunassigned\n6\t3\tcortex\n"
	if string(b) != want {
		t.Errorf("labels.tsv =\n%s", b)
	}
	if err := WriteRegionTable(filepath.Join(dir, "regions.tsv"), final); err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(filepath.Join(dir, "regions.tsv"))
	if !strings.HasPrefix(string(b), "label_id\tname\tcolor\tpixel_count\n1\tcortex\t#0072B2\t0\n2\trest\t") {
		t.Errorf("regions.tsv =\n%s", b)
	}
}
