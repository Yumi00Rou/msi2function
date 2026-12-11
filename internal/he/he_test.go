package he

import (
	"bufio"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"golang.org/x/image/tiff"

	"msi2function/internal/apperr"
	"msi2function/internal/regions"
)

func savePNG(t *testing.T, path string, img image.Image) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
}

func gradient(w, h int) *image.NRGBA {
	m := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			m.SetNRGBA(x, y, color.NRGBA{uint8(x * 255 / w), uint8(y * 255 / h), 128, 255})
		}
	}
	return m
}

func TestPrepareImagePNGAndTIFF(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	_ = os.MkdirAll(src, 0o755)
	png1 := filepath.Join(src, "slide.png")
	savePNG(t, png1, gradient(4000, 1000))
	out := filepath.Join(dir, "reg")
	info, err := PrepareImage(png1, out, 60)
	if err != nil {
		t.Fatal(err)
	}
	if info.Width != 4000 || info.Height != 1000 || info.ThumbWidth != 2000 || info.ThumbHeight != 500 || info.ThumbScale != 0.5 {
		t.Fatalf("thumb %+v", info)
	}
	if info.RegWidth != 512 || info.RegHeight != 128 || math.Abs(info.RegScale-0.128) > 1e-9 {
		t.Fatalf("reg %+v", info)
	}
	for _, f := range []string{"slide.png", ThumbFile, RegFile} {
		if _, err := os.Stat(filepath.Join(out, f)); err != nil {
			t.Fatal(f, err)
		}
	}
	// the thumbnail is an area average: the middle column of the gradient
	f, _ := os.Open(filepath.Join(out, ThumbFile))
	img, _, err := image.Decode(f)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	r, _, _, _ := img.At(1000, 250).RGBA()
	if d := math.Abs(float64(r>>8) - 127.5); d > 4 {
		t.Fatalf("thumbnail red at centre %d", r>>8)
	}

	// TIFF, smaller than the thumbnail: kept at full size; grid 200 -> registration side 800
	tf := filepath.Join(src, "small.tif")
	fh, _ := os.Create(tf)
	if err := tiff.Encode(fh, gradient(900, 600), nil); err != nil {
		t.Fatal(err)
	}
	fh.Close()
	info, err = PrepareImage(tf, out, 200)
	if err != nil {
		t.Fatal(err)
	}
	if info.ThumbWidth != 900 || info.ThumbScale != 1 || info.RegWidth != 800 || info.RegHeight != 533 {
		t.Fatalf("tiff %+v", info)
	}

	if _, err := PrepareImage(filepath.Join(src, "x.svs"), out, 10); err == nil || !strings.Contains(apperr.English(apperr.MessageOf(err)), "Whole-slide") {
		t.Fatalf("svs: %v", err)
	}
}

func TestPrepareImageTooLarge(t *testing.T) {
	// A PNG header claiming 40000 × 10 pixels: DecodeConfig is enough to refuse it.
	dir := t.TempDir()
	p := filepath.Join(dir, "huge.png")
	m := image.NewGray(image.Rect(0, 0, 40000, 1))
	savePNG(t, p, m)
	_, err := PrepareImage(p, filepath.Join(dir, "out"), 10)
	if err == nil || !strings.Contains(apperr.MessageOf(err), "太大") {
		t.Fatalf("want too large, got %v", err)
	}
}

func pt(x, y float64) *Point { return &Point{x, y} }

func TestFitAffineAndResiduals(t *testing.T) {
	truth := Affine{{10, -2, 30}, {1.5, 9, -4}}
	var ls []Landmark
	for i, p := range [][2]float64{{0, 0}, {50, 3}, {10, 40}, {60, 60}, {25, 18}} {
		u, v := truth.Apply(p[0], p[1])
		ls = append(ls, Landmark{ID: i + 1, MSI: pt(p[0], p[1]), HE: pt(u, v)})
	}
	ls = append(ls, Landmark{ID: 9, MSI: pt(3, 3)}) // incomplete: ignored
	a, err := FitAffine(ls)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		for j := range 3 {
			if math.Abs(a[i][j]-truth[i][j]) > 1e-6 {
				t.Fatalf("fit %v", a)
			}
		}
	}
	// exact with 3 pairs
	if a3, err := FitAffine(ls[:3]); err != nil || math.Abs(a3[0][2]-30) > 1e-6 {
		t.Fatalf("3 pairs %v %v", a3, err)
	}
	// one noisy pair: residual in MSI pixels
	ls[4].HE = pt(ls[4].HE[0]+20, ls[4].HE[1])
	a, _ = FitAffine(ls)
	rms, ok := RMS(a, ls)
	if !ok || rms <= 0 || rms > 2 {
		t.Fatalf("rms %v", rms)
	}
	if _, err := FitAffine([]Landmark{{MSI: pt(0, 0), HE: pt(0, 0)}, {MSI: pt(1, 1), HE: pt(1, 1)}, {MSI: pt(2, 2), HE: pt(2, 2)}}); err == nil {
		t.Fatal("collinear accepted")
	}
	inv, _ := truth.Inverse()
	x, y := inv.Apply(truth.Apply(7, 11))
	if math.Abs(x-7) > 1e-9 || math.Abs(y-11) > 1e-9 {
		t.Fatal("inverse")
	}
}

func TestAssign(t *testing.T) {
	// 6 × 4 grid at xmin 2, ymin 5; H&E = MSI × 10 (pixel centre x -> u = 10x + 5)
	c := &regions.Coords{}
	for y := 5; y < 9; y++ {
		for x := 2; x < 8; x++ {
			c.X, c.Y = append(c.X, x), append(c.Y, y)
		}
	}
	c.XMin, c.YMin, c.Width, c.Height = 2, 5, 6, 4
	aff := Affine{{10, 0, 5}, {0, 10, 5}}
	r := &Registration{
		Affine:  &aff,
		Regions: []Region{{ID: "a", Name: "left", Color: "#FF0000"}, {ID: "b", Name: "spot"}},
		Shapes: []Shape{
			// left half (grid x 0..2 -> u 5..25) with a hole around grid (1, 1) -> (15, 15)
			{ID: "1", Region: "a", Kind: "polygon", Rings: [][]Point{{{0, 0}, {30, 0}, {30, 40}, {0, 40}}, {{12, 12}, {18, 12}, {18, 18}, {12, 18}}}},
			// brush around grid (4, 2) -> (45, 25), radius 3
			{ID: "2", Region: "b", Kind: "brush", Points: []Point{{45, 25}}, Radius: 3},
			// later shape on top: grid (0, 3) -> (5, 35)
			{ID: "3", Region: "b", Kind: "brush", Points: []Point{{0, 35}, {10, 35}}, Radius: 1},
		},
	}
	a, err := Assign(c, r)
	if err != nil {
		t.Fatal(err)
	}
	at := func(gx, gy int) string { return a.Labels[gy*6+gx] }
	if at(0, 0) != "left" || at(2, 2) != "left" || at(1, 1) != "" || at(3, 0) != "" || at(4, 2) != "spot" || at(0, 3) != "spot" {
		t.Fatalf("labels %q", a.Labels)
	}
	rs, un := a.Regions()
	if len(rs) != 2 || rs[0].Color != "#FF0000" || rs[0].Pixels != 10 || rs[1].Pixels != 2 || un != 12 {
		t.Fatalf("regions %+v unassigned %d", rs, un)
	}
	r.Grid = &Grid{Width: 7, Height: 4, XMin: 2, YMin: 5}
	if _, err := Assign(c, r); err == nil {
		t.Fatal("other grid accepted")
	}
}

func TestParseGeoJSON(t *testing.T) {
	src := `{"type":"FeatureCollection","features":[
	 {"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[0,0],[100,0],[100,100],[0,100],[0,0]],[[40,40],[60,40],[60,60],[40,60],[40,40]]]},
	  "properties":{"objectType":"annotation","classification":{"name":"Tumor","color":[200,0,0]}}},
	 {"type":"Feature","geometry":{"type":"MultiPolygon","coordinates":[[[[200,0],[300,0],[300,50],[200,0]]],[[[400,0],[500,0],[500,50],[400,0]]]]},
	  "properties":{"name":"Stroma"}},
	 {"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[0,200],[10,200],[10,210],[0,200]]]},
	  "properties":{"classification":{"name":"Tumor"}}},
	 {"type":"Feature","geometry":{"type":"Point","coordinates":[5,5]},"properties":{}}
	]}`
	rs, shapes, err := ParseGeoJSON([]byte(src))
	if err != nil {
		t.Fatal(err)
	}
	if len(rs) != 2 || rs[0].Name != "Tumor" || rs[0].Color != "#C80000" || rs[1].Name != "Stroma" || rs[1].Color == "" {
		t.Fatalf("regions %+v", rs)
	}
	if len(shapes) != 4 || len(shapes[0].Rings) != 2 || len(shapes[0].Rings[0]) != 4 || shapes[3].Region != rs[0].ID || shapes[1].Region != rs[1].ID {
		t.Fatalf("shapes %+v", shapes)
	}
	if !shapes[0].Contains(10, 10) || shapes[0].Contains(50, 50) || !shapes[2].Contains(450, 10) {
		t.Fatal("contains")
	}
	// QuPath's plain array export
	if rs, _, err := ParseGeoJSON([]byte(`[{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]},"properties":{}}]`)); err != nil || rs[0].Name != "annotation" {
		t.Fatalf("array %v %v", rs, err)
	}
	if _, _, err := ParseGeoJSON([]byte(`{"type":"FeatureCollection","features":[]}`)); err == nil {
		t.Fatal("empty accepted")
	}
}

func TestRegistrationRoundTrip(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "registration", "registration.json")
	if r, err := Load(p); r != nil || err != nil {
		t.Fatalf("missing file: %v %v", r, err)
	}
	truth := Affine{{11, 0, 3}, {0, 11, 4}}
	var ls []Landmark
	for i, q := range [][2]float64{{0, 0}, {20, 0}, {0, 20}} {
		u, v := truth.Apply(q[0], q[1])
		ls = append(ls, Landmark{ID: i + 1, MSI: pt(q[0], q[1]), HE: pt(u, v)})
	}
	r := &Registration{
		Image: &ImageInfo{Original: "a.png", Width: 100, Height: 80, Thumb: ThumbFile, ThumbScale: 1},
		Grid:  &Grid{Width: 10, Height: 8, XMin: 1, YMin: 1}, Landmarks: ls, Mode: ModeLandmarks,
		Regions: []Region{{ID: "r1", Name: "tumour", Color: "#123456"}},
		Shapes:  []Shape{{ID: "s1", Region: "r1", Kind: "polygon", Rings: [][]Point{{{0, 0}, {5, 0}, {5, 5}}}}},
		GeoJSON: "qupath.geojson",
	}
	if err := r.Finish("1.2.3"); err != nil {
		t.Fatal(err)
	}
	if r.Affine == nil || math.Abs(r.Affine[0][0]-11) > 1e-9 || r.Tool != LandmarkTool || r.ToolVersion != "1.2.3" || r.RMS == nil || *r.RMS > 1e-9 {
		t.Fatalf("finish %+v", r)
	}
	if err := Save(p, r); err != nil {
		t.Fatal(err)
	}
	q, err := Load(p)
	if err != nil || q == nil {
		t.Fatal(err)
	}
	if mustJSON(q) != mustJSON(r) {
		t.Fatalf("round trip\n%s\n%s", mustJSON(q), mustJSON(r))
	}
	// auto mode: the auto affine is used
	q.Mode, q.Auto = ModeAuto, &AutoInfo{Affine: Affine{{2, 0, 0}, {0, 2, 0}}, Tool: "SimpleITK", Version: "2.5.8"}
	if err := q.Finish("x"); err != nil || q.Affine[0][0] != 2 || q.ToolVersion != "2.5.8" {
		t.Fatalf("auto %+v %v", q, err)
	}
	q.Regions = append(q.Regions, Region{ID: "r2", Name: "tumour"})
	if err := q.Finish("x"); err == nil {
		t.Fatal("duplicate name accepted")
	}
}

// ---------------------------------------------------------------- he_register.py

// demoGrid reads demo_data_neg/labels.tsv as an MSI image (region -> value).
func demoGrid(t *testing.T) (int, int, []float64) {
	f, err := os.Open(filepath.Join("..", "..", "demo_data", "demo_data_neg", "labels.tsv"))
	if err != nil {
		t.Skip("demo data missing:", err)
	}
	defer f.Close()
	type px struct {
		x, y int
		v    float64
	}
	val := map[string]float64{"cortex": 1, "medulla": 0.55, "VESSEL": 0.25}
	var ps []px
	xmin, ymin, xmax, ymax := math.MaxInt, math.MaxInt, 0, 0
	sc := bufio.NewScanner(f)
	sc.Scan()
	for sc.Scan() {
		c := strings.Split(sc.Text(), "\t")
		x, _ := strconv.Atoi(c[0])
		y, _ := strconv.Atoi(c[1])
		ps = append(ps, px{x, y, val[c[2]]})
		xmin, ymin, xmax, ymax = min(xmin, x), min(ymin, y), max(xmax, x), max(ymax, y)
	}
	w, h := xmax-xmin+1, ymax-ymin+1
	g := make([]float64, w*h)
	for i := range g {
		g[i] = math.NaN()
	}
	for _, p := range ps {
		g[(p.y-ymin)*w+p.x-xmin] = p.v
	}
	return w, h, g
}

// TestAutoRegistration runs tools/he/he_register.py on a synthetic H&E: the
// demo region image upscaled × 11, rotated 12°, coloured, with noise.
// Needs MSI2FUNCTION_PYTHON (Python with SimpleITK and numpy).
func TestAutoRegistration(t *testing.T) {
	pyExe := os.Getenv(EnvPython)
	if pyExe == "" {
		t.Skip(EnvPython + " not set")
	}
	py := Python{Name: pyExe}
	if st := Check(py); !st.Available {
		t.Skip("python without SimpleITK: " + st.Detail)
	}
	w, h, g := demoGrid(t)
	th := 12 * math.Pi / 180
	s := 11.0
	truth := Affine{{s * math.Cos(th), -s * math.Sin(th), 0}, {s * math.Sin(th), s * math.Cos(th), 0}}
	// translate so the whole grid lands inside the canvas with a margin
	umin, vmin, umax, vmax := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, c := range [][2]float64{{-0.5, -0.5}, {float64(w) - 0.5, -0.5}, {-0.5, float64(h) - 0.5}, {float64(w) - 0.5, float64(h) - 0.5}} {
		u, v := truth.Apply(c[0], c[1])
		umin, vmin, umax, vmax = math.Min(umin, u), math.Min(vmin, v), math.Max(umax, u), math.Max(vmax, v)
	}
	truth[0][2], truth[1][2] = 120-umin, 90-vmin
	cw, ch := int(umax-umin)+240, int(vmax-vmin)+180
	inv, _ := truth.Inverse()
	rng := rand.New(rand.NewSource(1))
	img := image.NewNRGBA(image.Rect(0, 0, cw, ch))
	for j := range ch {
		for i := range cw {
			x, y := inv.Apply(float64(i)+0.5, float64(j)+0.5)
			gx, gy := int(math.Round(x)), int(math.Round(y))
			v := 0.0
			if gx >= 0 && gy >= 0 && gx < w && gy < h && !math.IsNaN(g[gy*w+gx]) {
				v = g[gy*w+gx]
			}
			n := rng.NormFloat64() * 12
			clamp := func(f float64) uint8 { return uint8(math.Max(0, math.Min(255, f))) }
			// white background; tissue pink -> purple with the value
			img.SetNRGBA(i, j, color.NRGBA{clamp(245 - 70*v + n), clamp(242 - 170*v + n), clamp(245 - 60*v + n), 255})
		}
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "synthetic_he.png")
	savePNG(t, src, img)
	reg := filepath.Join(dir, "registration")
	info, err := PrepareImage(src, reg, max(w, h))
	if err != nil {
		t.Fatal(err)
	}
	msi := filepath.Join(reg, "msi_image.png")
	if err := WriteMSIPNG(msi, w, h, g); err != nil {
		t.Fatal(err)
	}
	script, _ := filepath.Abs(filepath.Join("..", "..", "tools", "he", "he_register.py"))
	meanErr := func(a Affine) float64 {
		var sum float64
		n := 0
		for y := 0; y < h; y += 3 {
			for x := 0; x < w; x += 3 {
				u, v := a.Apply(float64(x), float64(y))
				bx, by := inv.Apply(u, v)
				sum += math.Hypot(bx-float64(x), by-float64(y))
				n++
			}
		}
		return sum / float64(n)
	}
	for _, withInit := range []bool{false, true} {
		req := Request{MSI: msi, HE: filepath.Join(reg, RegFile), HEScale: 1 / info.RegScale, Transform: "affine", Result: filepath.Join(reg, "auto_result.json")}
		if withInit { // rough landmarks: 1° and 1.5 % off, shifted by 10 px
			t2, s2 := th+1*math.Pi/180, s*1.015
			init := Affine{{s2 * math.Cos(t2), -s2 * math.Sin(t2), truth[0][2] + 10}, {s2 * math.Sin(t2), s2 * math.Cos(t2), truth[1][2] - 10}}
			req.Init = &init
		}
		res, log, err := RunAuto(context.Background(), py, script, filepath.Join(reg, "auto_request.json"), req)
		if err != nil {
			t.Fatalf("init=%v: %v\n%s", withInit, err, strings.Join(log, "\n"))
		}
		e := meanErr(res.Affine)
		t.Logf("init=%v: mean error %.3f MSI px, SimpleITK %s, metric %v", withInit, e, res.Version, *res.Metric)
		if e >= 1 {
			t.Fatalf("init=%v: mean error %.3f MSI px (affine %v, truth %v)", withInit, e, res.Affine, truth)
		}
	}
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }
