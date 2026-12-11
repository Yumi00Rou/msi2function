package main

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"msi2function/internal/he"
)

// TestHERegistrationApply: upload an H&E, landmarks (3 pairs), draw a polygon
// with a hole and a brush stroke, map to the MSI pixels; reopening restores
// the registration; with the dev R, the step-02 R code gives the same labels
// and the TIC image comes from the Tools worker.
func TestHERegistrationApply(t *testing.T) {
	a, p := regionsApp(t)
	// H&E: 600 × 440 (grid 57 × 41 × 10 + margin), u = 10 x + 7, v = 10 y + 9
	img := image.NewNRGBA(image.Rect(0, 0, 600, 440))
	for y := range 440 {
		for x := range 600 {
			img.SetNRGBA(x, y, color.NRGBA{230, uint8(100 + x%100), 200, 255})
		}
	}
	src := filepath.Join(t.TempDir(), "section.png")
	f, _ := os.Create(src)
	_ = png.Encode(f, img)
	f.Close()
	st, err := a.heSetImage(p.ID, src)
	if err != nil {
		t.Fatal(err)
	}
	r := st.Registration
	if r == nil || r.Image.Width != 600 || r.Grid.Width != 57 || r.Grid.XMin != 3 || !strings.HasPrefix(st.Thumb, "data:image/jpeg;base64,") {
		t.Fatalf("state %+v", r)
	}
	if _, err := os.Stat(filepath.Join(a.heDir(p.ID), "section.png")); err != nil {
		t.Fatal("original not kept:", err)
	}
	pt := func(x, y float64) *he.Point { return &he.Point{x, y} }
	edit := HEEdit{
		Mode: he.ModeLandmarks,
		Landmarks: []he.Landmark{
			{ID: 1, MSI: pt(0, 0), HE: pt(7, 9)}, {ID: 2, MSI: pt(50, 0), HE: pt(507, 9)}, {ID: 3, MSI: pt(0, 40), HE: pt(7, 409)},
			{ID: 4, MSI: pt(10, 10)}, // incomplete
		},
		Regions: []he.Region{{ID: "r1", Name: "upper", Color: "#AA0000"}, {ID: "r2", Name: "spot", Color: "#00AA00"}},
		Shapes: []he.Shape{
			{ID: "s1", Region: "r1", Kind: "polygon", Rings: [][]he.Point{{{0, 0}, {600, 0}, {600, 200}, {0, 200}}, {{200, 50}, {400, 50}, {400, 150}, {200, 150}}}},
			{ID: "s2", Region: "r2", Kind: "brush", Points: []he.Point{{300, 100}, {320, 100}}, Radius: 12},
		},
	}
	saved, err := a.HESave(p.ID, edit)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Affine == nil || saved.Affine[0][0] < 9.999 || saved.Affine[0][0] > 10.001 || saved.Tool != he.LandmarkTool {
		t.Fatalf("affine %+v", saved)
	}
	// reopening restores everything
	st2, err := a.HELoad(p.ID)
	if err != nil || len(st2.Registration.Shapes) != 2 || len(st2.Registration.Landmarks) != 4 || st2.Registration.Regions[1].Name != "spot" {
		t.Fatalf("reload %+v %v", st2.Registration, err)
	}
	q, err := a.HEApply(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if q.Labels.Method != "he" || len(q.Labels.Regions) != 2 || q.Labels.Total != 1775 || q.Params.S2.Method != "he" {
		t.Fatalf("labels %+v", q.Labels)
	}
	// check against a direct count: grid y (v = 10 gy + 9) < 200 -> gy <= 19
	c, _ := a.projectCoords(p)
	upper, spot := 0, 0
	for i := range c.X {
		gx, gy := float64(c.X[i]-c.XMin), float64(c.Y[i]-c.YMin)
		u, v := 10*gx+7, 10*gy+9
		inHole := u > 200 && u < 400 && v > 50 && v < 150
		nearSpot := (v-100)*(v-100)+sq(max(0, max(300-u, u-320))) <= 144
		switch {
		case nearSpot:
			spot++
		case v < 200 && !inHole:
			upper++
		}
	}
	got := map[string]int{}
	for _, g := range q.Labels.Regions {
		got[g.Name] = g.Pixels
	}
	if got["upper"] != upper || got["spot"] != spot || spot == 0 {
		t.Fatalf("pixels %v, want upper %d spot %d", got, upper, spot)
	}
	sc, err := a.StepScript(p.ID, "s2")
	if err != nil || !strings.Contains(sc.Code, "in_rings <- function") || !strings.Contains(sc.Code, "qr.solve(X, U)") || !strings.Contains(sc.Code, "registration.json") {
		t.Fatalf("script %v\n%s", err, sc.Code)
	}

	rscript := os.Getenv("MSI2FUNCTION_RSCRIPT")
	if rscript == "" {
		t.Log("MSI2FUNCTION_RSCRIPT not set: R code and TIC image not run")
	} else {
		labelsPath := filepath.Join(q.Dir, "regions", "labels.tsv")
		want := readFile(t, labelsPath)
		_ = os.Remove(labelsPath)
		code := sc.Code[:strings.Index(sc.Code, "# ---- Pipeline ----")]
		script := filepath.Join(t.TempDir(), "step2.R")
		_ = os.WriteFile(script, []byte(code), 0o644)
		cmd := exec.Command(rscript, script)
		cmd.Env = append(os.Environ(), "R_LIBS="+os.Getenv("MSI2FUNCTION_R_LIBS"))
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("step 02 R code failed: %v\n%s", err, out)
		}
		if got := strings.ReplaceAll(readFile(t, labelsPath), "\r\n", "\n"); got != want {
			t.Errorf("R code labels differ from the app's (%d vs %d bytes)", len(got), len(want))
		}
		// the TIC image from the Tools worker (dev R): one value per grid cell
		if mi, err := a.HEMsiImage(p.ID, nil, 0); err != nil || mi.Width != 57 || len(mi.Values) != 57*41 || mi.Label != "TIC" {
			t.Errorf("TIC image %v %d %s", err, len(mi.Values), mi.Label)
		}
	}

	// Auto mode: the R code shows the he_register.py command and the versions.
	reg, _ := he.Load(a.heFile(p.ID))
	m := -0.9
	reg.Auto = &he.AutoInfo{Affine: *saved.Affine, Metric: &m, Tool: "SimpleITK", Version: "2.5.8", Python: "3.12.1", MsiImage: "TIC"}
	reg.Mode = he.ModeAuto
	_ = reg.Finish(AppVersion)
	_ = he.Save(a.heFile(p.ID), reg)
	sc, _ = a.StepScript(p.ID, "s2")
	if !strings.Contains(sc.Code, "he_register.py") || !strings.Contains(sc.Code, "SimpleITK 2.5.8") || !strings.Contains(sc.Code, "Python 3.12.1") {
		t.Errorf("auto script:\n%s", sc.Code)
	}
}

func sq(x float64) float64 { return x * x }
