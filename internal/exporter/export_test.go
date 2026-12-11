package exporter

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/xml"
	"image"
	"image/color"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"msi2function/internal/project"
)

func TestNaming(t *testing.T) {
	cases := map[string]string{
		"kidney_neg":            "kidney_neg",
		"Kidney neg (v2)":       "Kidney_neg_v2",
		"  a / b \\ c:*?  ":     "a_b_c",
		"小鼠肾脏 负离子":              "小鼠肾脏_负离子",
		"...":                   "project",
		"a__b":                  "a_b",
		strings.Repeat("x", 80): strings.Repeat("x", 60),
	}
	for in, want := range cases {
		if got := SafeName(in, "project"); got != want {
			t.Errorf("SafeName(%q) = %q, want %q", in, got, want)
		}
	}
	if got := FileName("kidney_neg", "s3", "volcano", "pdf"); got != "kidney_neg_step03_volcano.pdf" {
		t.Errorf("FileName = %q", got)
	}
	if got := FileName("My project", "", "report", ".html"); got != "My_project_report.html" {
		t.Errorf("FileName project-level = %q", got)
	}
	slugs := map[string]string{
		"regionMap": "region_map", "de_features.tsv": "de_features", "Top FC!": "top_fc",
		"evidence/0.json": "evidence_0", "火山图": "", "kSel": "k_sel", "ms2Stats": "ms2_stats",
	}
	for in, want := range slugs {
		if want == "" {
			want = "file"
		}
		if got := Slug(in, "file"); got != want {
			t.Errorf("Slug(%q) = %q, want %q", in, got, want)
		}
	}
	for id, want := range map[string]string{"s1": "01_import", "s2": "02_regions", "s3": "03_differences", "s4": "04_pseudo_ms2", "s5": "05_candidates", "s6": "06_modules"} {
		if got := StepFolder(id); got != want {
			t.Errorf("StepFolder(%s) = %q", id, got)
		}
	}
	used := map[string]bool{}
	a := SheetName("03_de_features", used)
	b := SheetName("03_de_features", used)
	c := SheetName("a/b:c*d?[e]"+strings.Repeat("z", 40), used)
	if a != "03_de_features" || b != "03_de_features_2" || len([]rune(c)) > 31 || strings.ContainsAny(c, `/:*?[]`) {
		t.Errorf("SheetName: %q %q %q", a, b, c)
	}
}

func TestYAML(t *testing.T) {
	p := &project.Project{
		ID: "kidney-neg", Name: "kidney neg", Plan: []string{"s1", "s2"},
		Data:   &project.Data{Format: "imzml", Files: []string{"data/a.imzML", "data/a.ibd"}},
		Labels: &project.Labels{File: "data/labels.tsv"},
		Params: project.Params{
			S2: &project.S2Params{Reference: "cortex", Comparison: "true", Exclude: []string{}},
			S4: &project.S4Params{IonMode: "negative", Workers: 4},
		},
	}
	y, err := ProjectParamsYAML(p, "0.1.0", time.Date(2026, 12, 11, 9, 30, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	want := `# SpatialMetabo project parameters (current settings)
project: kidney neg
id: kidney-neg
exported: "2026-12-11T09:30:00Z"
app: SpatialMetabo 0.1.0
data:
  format: imzml
  files:
    - data/a.imzML
    - data/a.ibd
labels: data/labels.tsv
params:
  s2:
    reference: cortex
    comparison: "true"
    exclude: []
  s3:
    log2fc: 0.25
    fdr: 0.05
    pAdjust: BH
    tilePixels: 20
    regionMinPixels: 30
  s4:
    ionMode: negative
    workers: 4
    adducts:
      - "[M-H]-"
      - "[M+Cl]-"
    minRho: 0.8
    minMzGap: 10
    precursorPpm: 10
    fragmentPpm: 15
    minMatchedPeaks: 2
  s5:
    ms1Ppm: 10
    minPriorityScore: 0
    weights:
      pseudo: 0.7
      ms1: 0.1
      spatial: 0.2
      cluster: 0.1
  s6:
    kMode: auto
    kMin: 2
    kMax: 8
    k: 5
    minModuleSize: 5
plan:
  - s1
  - s2
`
	if string(y) != want {
		t.Errorf("params.yaml:\n%s\nwant:\n%s", y, want)
	}
	got, err := YAML([]byte(`{"a":[{"x":1,"y":[1,[]]},[2,3]],"b":{},"c":null,"d":" lead","e":"a: b","f":"-x"}`))
	if err != nil {
		t.Fatal(err)
	}
	want2 := "a:\n  - x: 1\n    \"y\":\n      - 1\n      - []\n  - - 2\n    - 3\nb: {}\nc: null\nd: \" lead\"\ne: \"a: b\"\nf: \"-x\"\n"
	if string(got) != want2 {
		t.Errorf("YAML nested:\n%s\nwant:\n%s", got, want2)
	}
}

// sheetXML is enough of a worksheet to read cells back.
type sheetXML struct {
	Rows []struct {
		R     string `xml:"r,attr"`
		Cells []struct {
			R string `xml:"r,attr"`
			T string `xml:"t,attr"`
			S string `xml:"s,attr"`
			V string `xml:"v"`
			I string `xml:"is>t"`
		} `xml:"c"`
	} `xml:"sheetData>row"`
}

func TestXLSX(t *testing.T) {
	var buf bytes.Buffer
	err := WriteXLSX(&buf, []Sheet{
		{Name: "03_de_features", Rows: [][]string{{"id", "mz", "log2fc", "note"}, {"F007", "123.45", "-1.5e-3", "a<b & c"}, {"F008", "007", "NA", ""}}},
		{Name: "03_de_features", Rows: [][]string{{"x"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatalf("xlsx is not a zip: %v", err)
	}
	files := map[string][]byte{}
	for _, f := range zr.File {
		rc, _ := f.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		files[f.Name] = b
		var any struct{}
		if err := xml.Unmarshal(b, &any); err != nil {
			t.Errorf("%s is not well-formed XML: %v", f.Name, err)
		}
	}
	for _, need := range []string{"[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"} {
		if files[need] == nil {
			t.Errorf("missing part %s", need)
		}
	}
	if !strings.Contains(string(files["xl/workbook.xml"]), `name="03_de_features_2"`) {
		t.Errorf("duplicate sheet name not made unique: %s", files["xl/workbook.xml"])
	}
	var sh sheetXML
	if err := xml.Unmarshal(files["xl/worksheets/sheet1.xml"], &sh); err != nil {
		t.Fatal(err)
	}
	if len(sh.Rows) != 3 {
		t.Fatalf("rows = %d", len(sh.Rows))
	}
	h := sh.Rows[0].Cells
	if h[0].T != "inlineStr" || h[0].I != "id" || h[0].S != "1" || h[3].R != "D1" {
		t.Errorf("header cells: %+v", h)
	}
	r2 := sh.Rows[1].Cells
	if r2[0].I != "F007" || r2[1].T != "" || r2[1].V != "123.45" || r2[2].V != "-0.0015" || r2[3].I != "a<b & c" {
		t.Errorf("row 2: %+v", r2)
	}
	r3 := sh.Rows[2].Cells
	if r3[1].I != "007" || r3[2].I != "NA" || len(r3) != 3 {
		t.Errorf("row 3 (leading zero / NA stay text, empty skipped): %+v", r3)
	}
	if ColName(0) != "A" || ColName(25) != "Z" || ColName(26) != "AA" || ColName(701) != "ZZ" || ColName(702) != "AAA" {
		t.Error("ColName")
	}
}

func testPNG(t *testing.T, w, h int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.NRGBA{uint8(x * 40), uint8(y * 40), 128, uint8(255 - x)})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestPNGDPI(t *testing.T) {
	raw := testPNG(t, 6, 4)
	b, err := SetPNGDPI(raw, 300)
	if err != nil {
		t.Fatal(err)
	}
	b, err = SetPNGDPI(b, 600) // replaces, not duplicates
	if err != nil {
		t.Fatal(err)
	}
	if n := bytes.Count(b, []byte("pHYs")); n != 1 {
		t.Errorf("pHYs chunks = %d", n)
	}
	w, h, dpi, err := PNGInfo(b)
	if err != nil || w != 6 || h != 4 || dpi < 599.9 || dpi > 600.1 {
		t.Errorf("PNGInfo = %d %d %v %v", w, h, dpi, err)
	}
	if _, err := png.Decode(bytes.NewReader(b)); err != nil {
		t.Errorf("PNG with pHYs does not decode: %v", err)
	}
}

// checkPDF verifies the header, trailer and every xref offset.
func checkPDF(t *testing.T, pdf []byte) {
	t.Helper()
	if !bytes.HasPrefix(pdf, []byte("%PDF-1.4")) || !bytes.HasSuffix(pdf, []byte("%%EOF\n")) {
		t.Fatal("PDF header/trailer")
	}
	m := regexp.MustCompile(`startxref\n(\d+)\n`).FindSubmatch(pdf)
	if m == nil {
		t.Fatal("no startxref")
	}
	x, _ := strconv.Atoi(string(m[1]))
	if !bytes.HasPrefix(pdf[x:], []byte("xref\n")) {
		t.Fatalf("startxref %d does not point at xref", x)
	}
	lines := strings.Split(string(pdf[x:]), "\n")
	n, _ := strconv.Atoi(strings.Fields(lines[1])[1])
	for i := 1; i < n; i++ {
		off, _ := strconv.Atoi(strings.Fields(lines[2+i])[0])
		want := strconv.Itoa(i) + " 0 obj"
		if !bytes.HasPrefix(pdf[off:], []byte(want)) {
			t.Errorf("xref entry %d -> %q", i, pdf[off:off+12])
		}
	}
}

func TestSVGToPDF(t *testing.T) {
	img := base64.StdEncoding.EncodeToString(testPNG(t, 3, 3))
	svg := `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300" font-family="Segoe UI">
<rect x="0" y="0" width="400" height="300" fill="#ffffff"/>
<svg x="10" y="10" width="200" height="100" viewBox="0 0 400 200">
  <g transform="translate(5,5)" style="stroke: rgb(98, 101, 113); stroke-width: 1px">
    <line x1="0" y1="0" x2="100" y2="0" stroke-dasharray="3 2"/>
    <polyline points="0,0 10,10 20,5" fill="none"/>
    <circle cx="50" cy="50" r="4" fill="rgba(47, 111, 219, 0.5)"/>
    <rect x="1" y="1" width="20" height="10" rx="3" fill="#2f6fdb"/>
    <path d="M10 10 h 20 v 5 l -3 3 c 1 1 2 2 3 3 s 1 1 2 2 q 1 1 2 2 t 3 3 a 5 5 0 0 1 5 5 z" fill="none"/>
  </g>
  <text x="200" y="190" text-anchor="middle" font-size="12" fill="rgb(37, 38, 43)">m/z × 10 – ok</text>
  <text x="11" y="100" transform="rotate(-90 11 100)" font-weight="600">空间相关 ρ <tspan>(a)</tspan></text>
</svg>
<image x="250" y="20" width="90" height="90" preserveAspectRatio="none" href="data:image/png;base64,` + img + `"/>
<title>ignored</title>
</svg>`
	pdf, err := SVGToPDF([]byte(svg))
	if err != nil {
		t.Fatal(err)
	}
	checkPDF(t, pdf)
	s := string(pdf)
	for _, want := range []string{"/MediaBox [0 0 300 225]", "/BaseFont /STSong-Light", "/Subtype /Image", "/SMask", "/ExtGState"} {
		if !strings.Contains(s, want) {
			t.Errorf("PDF lacks %q", want)
		}
	}
	if _, err := SVGToPDF([]byte("<html/>")); err == nil {
		t.Error("non-SVG accepted")
	}
	// R plot path: PNG -> SVG -> PDF keeps the physical size (200 dpi).
	raw, _ := SetPNGDPI(testPNG(t, 400, 200), 200)
	rs, err := RasterSVG(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rs), `width="192"`) {
		t.Errorf("RasterSVG size: %.120s", rs)
	}
	pdf2, err := SVGToPDF(rs)
	if err != nil {
		t.Fatal(err)
	}
	checkPDF(t, pdf2)
	if !strings.Contains(string(pdf2), "/MediaBox [0 0 144 72]") {
		t.Error("R plot PDF size")
	}
}

func TestPathOps(t *testing.T) {
	ops := pathOps("M1-2L3.5.5ZM0 0A1 1 0 1 1 2 0")
	if !strings.Contains(ops, "1 -2 m") || !strings.Contains(ops, "3.5 0.5 l") || !strings.Contains(ops, "h\n") || strings.Count(ops, " c\n") < 2 {
		t.Errorf("pathOps:\n%s", ops)
	}
}

// fixture builds a project folder with finished runs of steps 1 and 3.
func fixture(t *testing.T) (Input, string) {
	t.Helper()
	dir := t.TempDir()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	write := func(rel, s string) {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		must(os.MkdirAll(filepath.Dir(p), 0o755))
		must(os.WriteFile(p, []byte(s), 0o644))
	}
	write("data/kidney.imzML", "<imzML/>")
	write("data/labels.tsv", "x\ty\tregion\n1\t1\tcortex\n")
	write("runs/r1-s1/outputs/manifest.json", `{"step":"s1","files":[{"name":"summary.json","kind":"json"},{"name":"viz.json","kind":"viz"}]}`)
	write("runs/r1-s1/outputs/summary.json", `{"pixels":4}`)
	write("runs/r1-s1/outputs/viz.json", `{}`)
	write("runs/r1-s1/run.log", "step 1 log\n")
	write("runs/r3-s3/outputs/manifest.json", `{"step":"s3","files":[{"name":"de_features.tsv","kind":"table","title":"Differential features"},{"name":"volcano.png","kind":"plot","title":"Volcano plot"},{"name":"../../escape.tsv","kind":"table"}]}`)
	write("runs/r3-s3/outputs/de_features.tsv", "\ufeffid\tmz\tlog2fc\nF1\t100.5\t2\nF2\t200.25\t-1\n")
	raw, _ := SetPNGDPI(testPNG(t, 20, 10), 200)
	must(os.WriteFile(filepath.Join(dir, "runs/r3-s3/outputs/volcano.png"), raw, 0o644))
	write("runs/r3-s3/run.log", "step 3 log\n")
	p := &project.Project{
		ID: "kidney", Name: "kidney neg", Plan: project.DefaultPlan(),
		Data:   &project.Data{Format: "imzml", Files: []string{"data/kidney.imzML"}},
		Labels: &project.Labels{File: "data/labels.tsv"},
		Params: project.Params{S2: &project.S2Params{Reference: "cortex", Comparison: "medulla", Exclude: []string{}}, S4: &project.S4Params{IonMode: "negative", Workers: 2}},
	}
	in := Input{
		Project: p, ProjectDir: dir, AppVersion: "0.1.0", Now: time.Date(2026, 12, 11, 10, 5, 0, 0, time.UTC),
		Pipeline: "library(msidataset)\n",
		SessionInfo: func(context.Context) (string, error) {
			return "R_VERSION=R version 4.5.2\nMSIDATASET_VERSION=0.2.1.9001\n----\nR version 4.5.2\n", nil
		},
		Tools: []ToolVersion{{Name: "reference", Version: "dev"}},
		Steps: []StepInfo{
			{ID: "s1", Title: "Import data", Status: "done", RunID: "r1-s1", RunDir: filepath.Join(dir, "runs/r1-s1"), Code: "# step 1\n", Settings: map[string]any{}, Pipeline: []byte(`{"input":{"path":"x"}}`)},
			{ID: "s2", Title: "Regions", Status: "ready", Code: "# step 2\n", Settings: p.Params.S2},
			{ID: "s3", Title: "Region differences", Status: "done", RunID: "r3-s3", RunDir: filepath.Join(dir, "runs/r3-s3"), Code: "# step 3\n", Settings: p.Params.S2},
		},
	}
	return in, dir
}

var all = Parts{Figures: true, Tables: true, Code: true, Params: true, Logs: true}

const tinySVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#2f6fdb"/><text x="1" y="8" font-size="8">volcano</text></svg>`

func runJob(t *testing.T, in Input, opts Options) Result {
	t.Helper()
	j, err := Begin(in, opts)
	if err != nil {
		t.Fatal(err)
	}
	pngB64 := base64.StdEncoding.EncodeToString(testPNG(t, 4, 2))
	for _, f := range []Figure{
		{Step: "s3", Name: "volcano", Title: "Volcano plot", SVG: tinySVG, PNG: "data:image/png;base64," + pngB64},
		{Step: "s3", Name: "volcano", Title: "Volcano again", SVG: tinySVG, PNG: pngB64},
		{Step: "s1", Name: "tic", Title: "TIC", SVG: tinySVG, PNG: pngB64},
		{Step: "s6", Name: "ignored", SVG: tinySVG}, // step not selected
	} {
		if err := j.AddFigure(f); err != nil {
			t.Fatal(err)
		}
	}
	res, err := j.Finish(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func listDir(t *testing.T, root string) []string {
	var out []string
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			r, _ := filepath.Rel(root, p)
			out = append(out, filepath.ToSlash(r))
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func TestFolderLayout(t *testing.T) {
	in, dir := fixture(t)
	res := runJob(t, in, Options{
		Steps: map[string]Parts{"s1": all, "s2": all, "s3": all},
		PNG:   300, SVG: true, PDF: true, Table: "csv", Repro: true, Report: true,
	})
	wantDir := filepath.Join(dir, "exports", "20261211_1005")
	if res.Path != wantDir {
		t.Errorf("path = %s, want %s", res.Path, wantDir)
	}
	got := listDir(t, res.Path)
	want := []string{
		"01_import/kidney_neg_step01_code.R",
		"01_import/kidney_neg_step01_params.yaml",
		"01_import/kidney_neg_step01_run.log",
		"01_import/kidney_neg_step01_summary.json",
		"01_import/kidney_neg_step01_tic.pdf",
		"01_import/kidney_neg_step01_tic.png",
		"01_import/kidney_neg_step01_tic.svg",
		"02_regions/kidney_neg_step02_code.R",
		"02_regions/kidney_neg_step02_params.yaml",
		"03_differences/kidney_neg_step03_code.R",
		"03_differences/kidney_neg_step03_de_features.csv",
		"03_differences/kidney_neg_step03_params.yaml",
		"03_differences/kidney_neg_step03_run.log",
		"03_differences/kidney_neg_step03_volcano.pdf",
		"03_differences/kidney_neg_step03_volcano.png",
		"03_differences/kidney_neg_step03_volcano.svg",
		"03_differences/kidney_neg_step03_volcano_2.pdf",
		"03_differences/kidney_neg_step03_volcano_2.png",
		"03_differences/kidney_neg_step03_volcano_2.svg",
		"03_differences/kidney_neg_step03_volcano_r.pdf",
		"03_differences/kidney_neg_step03_volcano_r.png",
		"03_differences/kidney_neg_step03_volcano_r.svg",
		"kidney_neg_report.html",
		"reproducibility/checksums.sha256",
		"reproducibility/kidney_neg_params.yaml",
		"reproducibility/kidney_neg_pipeline.R",
		"reproducibility/sessionInfo.txt",
		"reproducibility/tools.yaml",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("files:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if res.Files != len(want) {
		t.Errorf("Files = %d, want %d", res.Files, len(want))
	}
	read := func(rel string) string {
		b, err := os.ReadFile(filepath.Join(res.Path, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	if csv := read("03_differences/kidney_neg_step03_de_features.csv"); csv != "id,mz,log2fc\r\nF1,100.5,2\r\nF2,200.25,-1\r\n" {
		t.Errorf("csv = %q", csv)
	}
	_, _, dpi, _ := PNGInfo([]byte(read("01_import/kidney_neg_step01_tic.png")))
	if dpi < 299.9 || dpi > 300.1 {
		t.Errorf("figure PNG dpi = %v", dpi)
	}
	checkPDF(t, []byte(read("03_differences/kidney_neg_step03_volcano.pdf")))
	if s := read("reproducibility/checksums.sha256"); !strings.Contains(s, "  data/kidney.imzML\n") || !strings.Contains(s, "  data/labels.tsv\n") || len(strings.Fields(strings.Split(s, "\n")[0])[0]) != 64 {
		t.Errorf("checksums = %q", s)
	}
	tools := read("reproducibility/tools.yaml")
	for _, w := range []string{"name: SpatialMetabo", "name: reference", "version: R version 4.5.2", "name: msidataset", "version: 0.2.1.9001", "step: s3", "run: r3-s3"} {
		if !strings.Contains(tools, w) {
			t.Errorf("tools.yaml lacks %q:\n%s", w, tools)
		}
	}
	params := read("03_differences/kidney_neg_step03_params.yaml")
	if !strings.Contains(params, "run: r3-s3") || !strings.Contains(params, "reference: cortex") {
		t.Errorf("step params:\n%s", params)
	}
	if p2 := read("02_regions/kidney_neg_step02_params.yaml"); !strings.Contains(p2, "run: null") {
		t.Errorf("step without run:\n%s", p2)
	}
	rep := read("kidney_neg_report.html")
	for _, w := range []string{"data:image/svg+xml;base64,", "data:image/png;base64,", "Differential features", "<td>200.25</td>", "Region differences"} {
		if !strings.Contains(rep, w) {
			t.Errorf("report lacks %q", w)
		}
	}
	// A second export in the same minute gets its own folder.
	if p := DefaultDest(dir, in.Now); p != wantDir+"_2" {
		t.Errorf("DefaultDest second = %s", p)
	}
}

func TestZipAndXLSX(t *testing.T) {
	in, dir := fixture(t)
	dest := filepath.Join(dir, "out", "export")
	res := runJob(t, in, Options{
		Steps: map[string]Parts{"s3": {Figures: true, Tables: true}, "s1": {Tables: true}},
		PDF:   true, Table: "xlsx", Dest: dest, Zip: true,
	})
	if res.Path != dest+".zip" {
		t.Fatalf("zip path = %s", res.Path)
	}
	if _, err := os.Stat(dest + ".zip.partial"); err == nil {
		t.Error("partial file left behind")
	}
	zr, err := zip.OpenReader(res.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	var names []string
	var xlsx []byte
	for _, f := range zr.File {
		names = append(names, f.Name)
		if strings.HasSuffix(f.Name, ".xlsx") {
			rc, _ := f.Open()
			xlsx, _ = io.ReadAll(rc)
			rc.Close()
		}
	}
	sort.Strings(names)
	want := []string{
		"01_import/kidney_neg_step01_summary.json",
		"03_differences/kidney_neg_step03_tables.xlsx",
		"03_differences/kidney_neg_step03_volcano.pdf",
		"03_differences/kidney_neg_step03_volcano_2.pdf",
		"03_differences/kidney_neg_step03_volcano_r.pdf",
	}
	if strings.Join(names, "\n") != strings.Join(want, "\n") {
		t.Errorf("zip entries:\n%s\nwant:\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}
	xr, err := zip.NewReader(bytes.NewReader(xlsx), int64(len(xlsx)))
	if err != nil {
		t.Fatalf("xlsx in zip: %v", err)
	}
	found := false
	for _, f := range xr.File {
		if f.Name == "xl/worksheets/sheet1.xml" {
			rc, _ := f.Open()
			b, _ := io.ReadAll(rc)
			rc.Close()
			found = strings.Contains(string(b), "<v>200.25</v>")
		}
	}
	if !found {
		t.Error("xlsx sheet1 lacks the table values")
	}

	// Flat single-step zip (the step-panel export) and abort cleanup.
	res2 := runJob(t, in, Options{Steps: map[string]Parts{"s3": all}, SVG: true, Dest: filepath.Join(dir, "one.zip"), Zip: true, Flat: true})
	zr2, err := zip.OpenReader(res2.Path)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range zr2.File {
		if strings.Contains(f.Name, "/") {
			t.Errorf("flat zip has folder entry %s", f.Name)
		}
	}
	zr2.Close()
	j, err := Begin(in, Options{Steps: map[string]Parts{"s3": all}, Dest: filepath.Join(dir, "gone")})
	if err != nil {
		t.Fatal(err)
	}
	j.Abort()
	if _, err := os.Stat(filepath.Join(dir, "gone")); err == nil {
		t.Error("aborted folder not removed")
	}
	if _, err := j.Finish(context.Background()); err == nil {
		t.Error("Finish after Abort succeeded")
	}
}
