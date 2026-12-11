package main

// Step 02 "Regions" by H&E registration (internal/he): upload the H&E,
// register it to the MSI (landmarks, or Auto with tools/he/he_register.py),
// draw regions on it, then map every data pixel centre to the H&E and give it
// the region containing it. Files in <project>/regions/registration/.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"msi2function/internal/apperr"
	"msi2function/internal/he"
	"msi2function/internal/paths"
	"msi2function/internal/project"
	"msi2function/internal/regions"
	"msi2function/internal/toolsrv"
)

var heAuto struct {
	mu      sync.Mutex
	cancel  context.CancelFunc
	project string
	status  *he.PythonStatus // cached once Python + SimpleITK were found
}

// HEState is what the H&E pane needs: the saved registration (nil before an
// image is uploaded) and the display thumbnail as a data URL.
type HEState struct {
	Registration *he.Registration `json:"registration"`
	Thumb        string           `json:"thumb"`
}

// HEMsiImage is the MSI image shown for registration: values 0–1 (scaled to
// the 99th percentile), row-major width × height, -1 where there is no pixel.
type HEMsiImage struct {
	Width  int       `json:"width"`
	Height int       `json:"height"`
	Values []float64 `json:"values"`
	Label  string    `json:"label"` // "TIC" or "m/z 760.5850"
}

// HEEdit is the part of registration.json the panel edits (the rest — image,
// grid, auto result, affine, tool — is kept or recomputed by Go).
type HEEdit struct {
	Landmarks []he.Landmark `json:"landmarks"`
	Mode      string        `json:"mode"`
	Regions   []he.Region   `json:"regions"`
	Shapes    []he.Shape    `json:"shapes"`
	GeoJSON   string        `json:"geojson"`
	MsiImage  he.MsiImage   `json:"msiImage"`
}

// HEGeoJSON is an imported QuPath GeoJSON: its regions and shapes (the panel
// adds them to its undoable state) and the copied file's name.
type HEGeoJSON struct {
	File    string      `json:"file"`
	Regions []he.Region `json:"regions"`
	Shapes  []he.Shape  `json:"shapes"`
}

func (a *App) heDir(id string) string  { return a.projectFile(id, he.Dir) }
func (a *App) heFile(id string) string { return a.projectFile(id, he.File) }

func (a *App) heState(id string, r *he.Registration) HEState {
	st := HEState{Registration: r}
	if r != nil && r.Image != nil {
		if b, err := os.ReadFile(filepath.Join(a.heDir(id), r.Image.Thumb)); err == nil {
			st.Thumb = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(b)
		}
	}
	return st
}

// HELoad returns the saved registration of a project (reopening restores everything).
func (a *App) HELoad(projectID string) (HEState, error) {
	if _, err := a.store.Get(projectID); err != nil {
		return HEState{}, err
	}
	r, err := he.Load(a.heFile(projectID))
	if err != nil {
		return HEState{}, err
	}
	return a.heState(projectID, r), nil
}

// HEChooseImage opens a dialog for the H&E (JPG / PNG / TIFF) and makes it
// the project's registration image. A new image starts a new registration
// (landmarks and drawn regions are for the old image). Cancel = unchanged.
func (a *App) HEChooseImage(projectID string) (HEState, error) {
	if _, err := a.store.Get(projectID); err != nil {
		return HEState{}, err
	}
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title: a.tr("选择 H&E 图像（JPG、PNG 或 TIFF）", "Choose the H&E image (JPG, PNG or TIFF)"),
		Filters: []wruntime.FileFilter{
			{DisplayName: a.tr("H&E 图像", "H&E image"), Pattern: "*.jpg;*.jpeg;*.png;*.tif;*.tiff"},
		},
	})
	if err != nil {
		return HEState{}, apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return a.HELoad(projectID)
	}
	return a.heSetImage(projectID, path)
}

func (a *App) heSetImage(id, path string) (HEState, error) {
	p, err := a.store.Get(id)
	if err != nil {
		return HEState{}, err
	}
	c, err := a.projectCoords(p)
	if err != nil {
		return HEState{}, err
	}
	info, err := he.PrepareImage(path, a.heDir(id), max(c.Width, c.Height))
	if err != nil {
		return HEState{}, err
	}
	r := &he.Registration{
		Version: 1, Image: info, Grid: &he.Grid{Width: c.Width, Height: c.Height, XMin: c.XMin, YMin: c.YMin},
		Mode: he.ModeLandmarks,
	}
	if old, _ := he.Load(a.heFile(id)); old != nil {
		r.MsiImage = old.MsiImage
		if old.Image != nil && old.Image.Original != info.Original {
			_ = os.Remove(filepath.Join(a.heDir(id), old.Image.Original))
		}
	}
	if err := r.Finish(AppVersion); err != nil {
		return HEState{}, err
	}
	if err := he.Save(a.heFile(id), r); err != nil {
		return HEState{}, err
	}
	return a.heState(id, r), nil
}

// HESave stores the panel's edits (landmarks, mode, regions, shapes) and
// returns the registration with the affine in use recomputed.
func (a *App) HESave(projectID string, e HEEdit) (*he.Registration, error) {
	if _, err := a.store.Get(projectID); err != nil {
		return nil, err
	}
	r, err := he.Load(a.heFile(projectID))
	if err != nil {
		return nil, err
	}
	if r == nil {
		return nil, apperr.Msg("请先上传 H&E 图像。")
	}
	r.Landmarks, r.Mode, r.Regions, r.Shapes, r.GeoJSON, r.MsiImage = e.Landmarks, e.Mode, e.Regions, e.Shapes, e.GeoJSON, e.MsiImage
	if err := r.Finish(AppVersion); err != nil {
		return nil, err
	}
	if err := he.Save(a.heFile(projectID), r); err != nil {
		return nil, err
	}
	return r, nil
}

// heMsiValues runs the TIC (mz nil) or one ion image on the project's data
// in the Tools worker and returns the raw grid (NaN = no pixel) and its label.
func (a *App) heMsiValues(p *project.Project, img he.MsiImage) (int, int, []float64, float64, string, error) {
	path, extra, err := a.projectInput(p)
	if err != nil {
		return 0, 0, nil, 0, "", err
	}
	if a.toolsrv.Busy() {
		return 0, 0, nil, 0, "", apperr.Msg("工具页正在运行工具，请等它结束。")
	}
	cmd, params, label := "tic_image", map[string]any{"upper": 0.99}, "TIC"
	if img.Mz != nil {
		tol := img.Tol
		if tol <= 0 {
			tol = 10
		}
		cmd = "ion_image"
		params = map[string]any{"mz": []float64{*img.Mz}, "tol": tol, "unit": "ppm", "normalize": "none", "upper": 0.99}
		label = "m/z " + strconv.FormatFloat(*img.Mz, 'f', 4, 64)
	}
	b, _ := json.Marshal(params)
	res, err := a.toolsrv.RunOn(path, extra, cmd, b, toolWorkers())
	if errors.Is(err, toolsrv.ErrCancelled) {
		return 0, 0, nil, 0, "", apperr.Msg("已取消。")
	}
	if err != nil {
		return 0, 0, nil, 0, "", err
	}
	var out struct {
		Width  int `json:"width"`
		Height int `json:"height"`
		Layers []struct {
			Values []*float64 `json:"values"`
			Hi     float64    `json:"hi"`
		} `json:"layers"`
	}
	if err := json.Unmarshal(res, &out); err != nil || len(out.Layers) == 0 || len(out.Layers[0].Values) != out.Width*out.Height {
		return 0, 0, nil, 0, "", apperr.New("MSI 图像的大小与数据网格不一致。", err)
	}
	vals := make([]float64, len(out.Layers[0].Values))
	for i, v := range out.Layers[0].Values {
		if v == nil {
			vals[i] = math.NaN()
		} else {
			vals[i] = *v
		}
	}
	return out.Width, out.Height, vals, out.Layers[0].Hi, label, nil
}

// HEMsiImage returns the MSI image for the registration panes: TIC when mz
// is nil, else the ion image of mz (± tol ppm, default 10).
func (a *App) HEMsiImage(projectID string, mz *float64, tol float64) (HEMsiImage, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return HEMsiImage{}, err
	}
	w, h, vals, hi, label, err := a.heMsiValues(p, he.MsiImage{Mz: mz, Tol: tol})
	if err != nil {
		return HEMsiImage{}, err
	}
	if hi <= 0 {
		hi = 1
	}
	out := HEMsiImage{Width: w, Height: h, Values: make([]float64, len(vals)), Label: label}
	for i, v := range vals {
		if math.IsNaN(v) {
			out.Values[i] = -1
		} else {
			out.Values[i] = math.Round(math.Min(1, math.Max(0, v/hi))*1000) / 1000
		}
	}
	return out, nil
}

// hePython is the Python that runs he_register.py: MSI2FUNCTION_PYTHON in
// development, else the analysis environment's python via micromamba run.
func (a *App) hePython() (he.Python, error) {
	if p := os.Getenv(he.EnvPython); p != "" {
		return he.Python{Name: p}, nil
	}
	if a.tools.Msi() == nil || a.tools.Dev != nil {
		return he.Python{}, apperr.Msg("自动配准需要分析环境中的 Python 和 SimpleITK，目前不可用；标志点配准仍可使用。")
	}
	return he.Python{Name: paths.Micromamba(), Args: []string{"run", "-p", a.layout.MsiEnv(), "python"}, Env: a.layout.MambaEnv()}, nil
}

func heScript() string { return filepath.Join(paths.BundledToolsDir(), "he", "he_register.py") }

// HEAutoStatus says whether Auto can run (Python with numpy and SimpleITK).
// A successful check is cached for the session.
func (a *App) HEAutoStatus() he.PythonStatus {
	heAuto.mu.Lock()
	if s := heAuto.status; s != nil {
		heAuto.mu.Unlock()
		return *s
	}
	heAuto.mu.Unlock()
	py, err := a.hePython()
	var st he.PythonStatus
	if err != nil {
		st = he.PythonStatus{Message: apperr.MessageOf(err)}
	} else if _, err := os.Stat(heScript()); err != nil {
		st = he.PythonStatus{Message: "自动配准需要分析环境中的 Python 和 SimpleITK，目前不可用；标志点配准仍可使用。", Detail: "missing " + heScript()}
	} else {
		st = he.Check(py)
	}
	if st.Available {
		heAuto.mu.Lock()
		heAuto.status = &st
		heAuto.mu.Unlock()
	}
	if a.currentSettings().Lang == "en" && st.Message != "" {
		if e := apperr.English(st.Message); e != "" {
			st.Message = e
		}
	}
	return st
}

// HEAuto runs he_register.py on the registration image and the MSI image
// chosen in the panel, starting from the landmark affine when there are ≥ 3
// pairs. The result becomes the affine in use (mode "auto").
func (a *App) HEAuto(projectID string) (*he.Registration, error) {
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	r, err := he.Load(a.heFile(projectID))
	if err != nil {
		return nil, err
	}
	if r == nil || r.Image == nil {
		return nil, apperr.Msg("请先上传 H&E 图像。")
	}
	st := a.HEAutoStatus()
	if !st.Available {
		return nil, apperr.Msg("自动配准需要分析环境中的 Python 和 SimpleITK，目前不可用；标志点配准仍可使用。")
	}
	py, err := a.hePython()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	heAuto.mu.Lock()
	if heAuto.cancel != nil {
		heAuto.mu.Unlock()
		cancel()
		return nil, apperr.Msg("自动配准正在运行。")
	}
	heAuto.cancel, heAuto.project = cancel, projectID
	heAuto.mu.Unlock()
	defer func() {
		heAuto.mu.Lock()
		heAuto.cancel, heAuto.project = nil, ""
		heAuto.mu.Unlock()
		cancel()
	}()
	w, h, vals, _, label, err := a.heMsiValues(p, r.MsiImage)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, apperr.Msg("已取消。")
	}
	dir := a.heDir(projectID)
	msi := filepath.Join(dir, "msi_image.png")
	if err := he.WriteMSIPNG(msi, w, h, vals); err != nil {
		return nil, err
	}
	req := he.Request{
		MSI: msi, HE: filepath.Join(dir, r.Image.Reg), HEScale: 1 / r.Image.RegScale,
		Transform: "affine", Result: filepath.Join(dir, "auto_result.json"),
	}
	if fit, err := he.FitAffine(r.Landmarks); err == nil {
		req.Init = &fit
	}
	res, log, err := he.RunAuto(ctx, py, heScript(), filepath.Join(dir, "auto_request.json"), req)
	if errors.Is(err, he.ErrCancelled) {
		return nil, apperr.Msg("已取消。")
	}
	if err != nil {
		return nil, apperr.New(apperr.MessageOf(err), fmt.Errorf("%v\n%s", err, strings.Join(log, "\n")))
	}
	res.Python, res.MsiImage = st.Python, label
	// Re-read: the panel may have saved edits while Auto ran.
	if cur, err := he.Load(a.heFile(projectID)); err == nil && cur != nil {
		r = cur
	}
	r.Auto, r.Mode = res, he.ModeAuto
	if err := r.Finish(AppVersion); err != nil {
		return nil, err
	}
	if err := he.Save(a.heFile(projectID), r); err != nil {
		return nil, err
	}
	return r, nil
}

// HECancelAuto stops a running automatic registration.
func (a *App) HECancelAuto() error {
	heAuto.mu.Lock()
	c := heAuto.cancel
	heAuto.mu.Unlock()
	if c != nil {
		c()
	}
	return nil
}

// HEImportGeoJSON opens a dialog for QuPath annotations (GeoJSON), copies
// the file into regions/registration/ and returns its regions and shapes;
// the panel adds them (undoably) and saves. Cancel = File "".
func (a *App) HEImportGeoJSON(projectID string) (HEGeoJSON, error) {
	if _, err := a.store.Get(projectID); err != nil {
		return HEGeoJSON{}, err
	}
	path, err := wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{
		Title:   a.tr("选择 QuPath 导出的 GeoJSON 标注", "Choose QuPath annotations (GeoJSON)"),
		Filters: []wruntime.FileFilter{{DisplayName: "GeoJSON", Pattern: "*.geojson;*.json"}},
	})
	if err != nil {
		return HEGeoJSON{}, apperr.New("无法打开文件对话框。", err)
	}
	if path == "" {
		return HEGeoJSON{Regions: []he.Region{}, Shapes: []he.Shape{}}, nil
	}
	return a.heImportGeoJSON(projectID, path)
}

func (a *App) heImportGeoJSON(id, path string) (HEGeoJSON, error) {
	rs, shapes, err := he.ReadGeoJSON(path)
	if err != nil {
		return HEGeoJSON{}, err
	}
	b, err := os.ReadFile(path)
	if err == nil {
		_ = os.MkdirAll(a.heDir(id), 0o755)
		err = os.WriteFile(filepath.Join(a.heDir(id), filepath.Base(path)), b, 0o644)
	}
	if err != nil {
		return HEGeoJSON{}, apperr.New("配准文件写入失败。", err)
	}
	return HEGeoJSON{File: filepath.Base(path), Regions: rs, Shapes: shapes}, nil
}

// HEApply maps every data pixel centre to the H&E with the affine in use and
// makes the drawn regions the step-02 regions (method "he").
func (a *App) HEApply(projectID string) (*project.Project, error) {
	if err := a.ensureIdle(projectID); err != nil {
		return nil, err
	}
	p, err := a.store.Get(projectID)
	if err != nil {
		return nil, err
	}
	r, err := he.Load(a.heFile(projectID))
	if err != nil {
		return nil, err
	}
	if r == nil || r.Image == nil {
		return nil, apperr.Msg("请先上传 H&E 图像。")
	}
	if err := r.Finish(AppVersion); err != nil {
		return nil, err
	}
	c, err := a.projectCoords(p)
	if err != nil {
		return nil, err
	}
	asg, err := he.Assign(c, r)
	if err != nil {
		return nil, err
	}
	_ = os.Remove(a.projectFile(p.ID, regions.SegFile))
	src := fmt.Sprintf("H&E %s · %s", r.Image.Name, r.Mode)
	return a.applyAssignment(p.ID, c, asg, project.MethodHE, src, nil)
}

// heRCode is the step-02 R code for method "he": read registration.json, the
// affine, map the data pixel centres to the H&E and assign the drawn regions
// (base R point in polygon / near a brush stroke), as he.Assign does.
func (a *App) heRCode(p *project.Project) string {
	q := func(path string) string { return strconv.Quote(filepath.ToSlash(path)) }
	var b strings.Builder
	r, _ := he.Load(a.heFile(p.ID))
	name := ""
	if r != nil && r.Image != nil {
		name = r.Image.Name
	}
	fmt.Fprintf(&b, "# Regions come from the H&E registration (%s). registration.json holds the image\n", name)
	b.WriteString("# sizes, the landmarks, the affine and the regions drawn on the H&E (polygons and brush\n")
	b.WriteString("# strokes in ORIGINAL H&E pixels; pixel (column j, row i) covers [j, j+1) x [i, i+1)).\n")
	b.WriteString("# MSI grid coordinates are x - xmin, y - ymin at pixel centres;\n")
	b.WriteString("# u = A[1, 1] * x + A[1, 2] * y + A[1, 3], v = A[2, 1] * x + A[2, 2] * y + A[2, 3].\n")
	b.WriteString("library(jsonlite)\n")
	fmt.Fprintf(&b, "reg <- fromJSON(%s, simplifyVector = FALSE)\n", q(a.heFile(p.ID)))
	if r != nil && r.GeoJSON != "" {
		fmt.Fprintf(&b, "# Regions imported from QuPath: %s (copied to regions/registration/).\n", r.GeoJSON)
	}
	if r != nil && r.Mode == he.ModeAuto && r.Auto != nil {
		pyCmd := "python"
		if py, err := a.hePython(); err == nil {
			pyCmd = py.String()
		}
		metric := "NA"
		if r.Auto.Metric != nil {
			metric = strconv.FormatFloat(*r.Auto.Metric, 'f', 4, 64)
		}
		b.WriteString("\n# The affine was computed automatically by tools/he/he_register.py (SimpleITK, Mattes\n")
		fmt.Fprintf(&b, "# mutual information; Python %s, SimpleITK %s; final metric %s; MSI image %s",
			orNA(r.Auto.Python), orNA(r.Auto.Version), metric, orNA(r.Auto.MsiImage))
		if r.Auto.Init {
			b.WriteString(";\n# started from the landmark affine")
		}
		b.WriteString(").\n# To run it again (writes auto_result.json; its \"affine\" is reg$affine):\n")
		fmt.Fprintf(&b, "# system2(%s, c(%s, %s))\n", q(pyCmd), q(heScript()), q(filepath.Join(a.heDir(p.ID), "auto_request.json")))
		b.WriteString("A <- matrix(unlist(reg$affine), nrow = 2, byrow = TRUE)\n")
	} else {
		b.WriteString("\n# The affine is the least-squares fit of the landmark pairs (exact for 3 pairs).\n" +
			"lm <- Filter(function(l) !is.null(l$msi) && !is.null(l$he), reg$landmarks)\n" +
			"X <- cbind(do.call(rbind, lapply(lm, function(l) unlist(l$msi))), 1)\n" +
			"U <- do.call(rbind, lapply(lm, function(l) unlist(l$he)))\n" +
			"A <- t(qr.solve(X, U))  # 2 x 3, the same as reg$affine\n")
	}
	b.WriteString("\n# Data pixel coordinates, in data order\n")
	if path, _, err := a.projectInput(p); err == nil && p.Data.Format == "csv" {
		fmt.Fprintf(&b, "co <- data.table::fread(%s, header = FALSE, select = 1:2, col.names = c(\"x\", \"y\"), data.table = FALSE)\n", q(path))
	} else if err == nil {
		fmt.Fprintf(&b, "co <- as.data.frame(Cardinal::coord(Cardinal::readMSIData(%s)))[, c(\"x\", \"y\")]\n", q(path))
	} else {
		fmt.Fprintf(&b, "co <- read.delim(%s)[, c(\"x\", \"y\")]  # the data file is not available\n", q(a.projectFile(p.ID, regions.LabelsRaw)))
	}
	b.WriteString(heRAssign)
	return b.String()
}

const heRAssign = `gx <- co$x - min(co$x); gy <- co$y - min(co$y)
u <- A[1, 1] * gx + A[1, 2] * gy + A[1, 3]
v <- A[2, 1] * gx + A[2, 2] * gy + A[2, 3]

# Point in polygon: even-odd ray casting over all rings (holes are extra rings)
in_rings <- function(u, v, rings) {
  inside <- logical(length(u))
  for (ring in rings) {
    p <- matrix(unlist(ring), ncol = 2, byrow = TRUE)
    j <- nrow(p)
    for (i in seq_len(nrow(p))) {
      cross <- ((p[i, 2] > v) != (p[j, 2] > v)) &
        (u < (p[j, 1] - p[i, 1]) * (v - p[i, 2]) / (p[j, 2] - p[i, 2]) + p[i, 1])
      inside <- xor(inside, cross)
      j <- i
    }
  }
  inside
}
# Brush stroke: within its radius of the stroke's path
near_path <- function(u, v, pts, r) {
  p <- matrix(unlist(pts), ncol = 2, byrow = TRUE)
  if (nrow(p) == 1) return((u - p[1, 1])^2 + (v - p[1, 2])^2 <= r^2)
  near <- logical(length(u))
  for (k in 2:nrow(p)) {
    ax <- p[k - 1, 1]; ay <- p[k - 1, 2]; dx <- p[k, 1] - ax; dy <- p[k, 2] - ay
    l2 <- dx^2 + dy^2
    t <- if (l2 > 0) pmin(1, pmax(0, ((u - ax) * dx + (v - ay) * dy) / l2)) else 0
    near <- near | (u - ax - t * dx)^2 + (v - ay - t * dy)^2 <= r^2
  }
  near
}

# Each pixel gets the region of the last-drawn shape containing its centre
region_name <- setNames(vapply(reg$regions, function(g) g$name, ""), vapply(reg$regions, function(g) g$id, ""))
region <- rep("unassigned", length(u))
done <- logical(length(u))
for (s in rev(reg$shapes)) {
  hit <- !done & (if (s$kind == "polygon") in_rings(u, v, s$rings) else near_path(u, v, s$points, s$radius))
  region[hit] <- region_name[[s$region]]
  done <- done | hit
}
labels <- data.frame(x = co$x, y = co$y, region = region)
`

func orNA(s string) string {
	if s == "" {
		return "NA"
	}
	return s
}
