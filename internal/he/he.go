// Package he implements step-02 regions from an H&E image: the image files
// (original, display thumbnail, registration image), the MSI → H&E affine
// (least squares from landmark pairs, or automatic with tools/he/he_register.py),
// regions drawn on the H&E (polygons, brush strokes, QuPath GeoJSON) and the
// assignment of every data pixel to the region that contains its centre.
//
// Coordinates (registration.json):
//
//	MSI   (x, y) grid coordinates x - xmin, y - ymin; pixel centres are integers.
//	H&E   (u, v) continuous coordinates of the ORIGINAL image; pixel (col j, row i)
//	      covers [j, j+1) × [i, i+1) (QuPath's convention).
//	affine [[a, b, c], [d, e, f]]: u = a*x + b*y + c, v = d*x + e*y + f.
//
// Files in <project>/regions/registration/: the original image, he_thumb.jpg,
// he_registration.png, registration.json, and for Auto msi_image.png,
// auto_request.json, auto_result.json; an imported GeoJSON is copied here too.
package he

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/project"
	"msi2function/internal/regions"
)

// Dir is the registration folder relative to the project.
const Dir = "regions/registration"

// File is registration.json relative to the project.
const File = Dir + "/registration.json"

const (
	ModeLandmarks = "landmarks"
	ModeAuto      = "auto"
	// LandmarkTool names the landmark fit in registration.json.
	LandmarkTool = "least squares affine (SpatialMetabo)"
)

// Affine maps MSI grid (x, y) to original H&E (u, v).
type Affine [2][3]float64

// Apply maps an MSI grid point.
func (m Affine) Apply(x, y float64) (float64, float64) {
	return m[0][0]*x + m[0][1]*y + m[0][2], m[1][0]*x + m[1][1]*y + m[1][2]
}

// Inverse maps H&E back to MSI; ok is false for a singular affine.
func (m Affine) Inverse() (Affine, bool) {
	a, b, c, d, e, f := m[0][0], m[0][1], m[0][2], m[1][0], m[1][1], m[1][2]
	det := a*e - b*d
	if math.Abs(det) < 1e-12 {
		return Affine{}, false
	}
	return Affine{{e / det, -b / det, (b*f - c*e) / det}, {-d / det, a / det, (c*d - a*f) / det}}, true
}

// Point is (x, y) or (u, v).
type Point = [2]float64

// Landmark is one pair of corresponding points; a side is nil while the
// user has clicked only the other one.
type Landmark struct {
	ID  int    `json:"id"`
	MSI *Point `json:"msi"`
	HE  *Point `json:"he"`
}

// Region is a named, coloured region drawn on the H&E.
type Region struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

// Shape is one drawn element of a region, in original H&E pixels.
//
//	polygon: Rings (first = outline, others = holes; even-odd rule)
//	brush:   Points (the stroke's path) and Radius: every point within Radius of the path
type Shape struct {
	ID     string    `json:"id"`
	Region string    `json:"region"` // Region.ID
	Kind   string    `json:"kind"`   // "polygon" | "brush"
	Rings  [][]Point `json:"rings,omitempty"`
	Points []Point   `json:"points,omitempty"`
	Radius float64   `json:"radius,omitempty"`
}

// AutoInfo is the last automatic registration.
type AutoInfo struct {
	Affine     Affine   `json:"affine"`
	Metric     *float64 `json:"metric"`
	Iterations int      `json:"iterations"`
	Stop       string   `json:"stop"`
	Tool       string   `json:"tool"`
	Version    string   `json:"version"`
	Python     string   `json:"python,omitempty"`
	// Init: the landmark affine was the starting point.
	Init bool `json:"init"`
	// MsiImage: the MSI image used ("TIC" or "m/z 760.585").
	MsiImage string `json:"msiImage,omitempty"`
}

// MsiImage is the MSI image shown for registration: TIC (Mz nil) or one m/z.
type MsiImage struct {
	Mz  *float64 `json:"mz"`
	Tol float64  `json:"tol,omitempty"` // ppm, default 10
}

// Grid is the MSI data grid the registration was made for.
type Grid struct {
	Width  int `json:"width"`
	Height int `json:"height"`
	XMin   int `json:"xmin"`
	YMin   int `json:"ymin"`
}

// Registration is registration.json.
type Registration struct {
	Version   int        `json:"version"`
	Image     *ImageInfo `json:"image"`
	Grid      *Grid      `json:"grid"`
	MsiImage  MsiImage   `json:"msiImage"`
	Landmarks []Landmark `json:"landmarks"`
	// Mode says where Affine comes from: "landmarks" (least squares fit of
	// the complete pairs, ≥ 3) or "auto" (Auto.Affine).
	Mode    string    `json:"mode"`
	Affine  *Affine   `json:"affine"`
	RMS     *float64  `json:"rms"` // landmark residual RMS in MSI pixels (under the affine in use)
	Auto    *AutoInfo `json:"auto"`
	Regions []Region  `json:"regions"`
	Shapes  []Shape   `json:"shapes"`
	GeoJSON string    `json:"geojson,omitempty"`
	// Tool / ToolVersion of the affine in use.
	Tool        string `json:"tool"`
	ToolVersion string `json:"toolVersion"`
}

// Load reads registration.json; (nil, nil) when there is none.
func Load(path string) (*Registration, error) {
	var r Registration
	if err := fsutil.ReadJSON(path, &r); err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, apperr.New("配准文件 registration.json 读不出来。", err)
	}
	r.normalize()
	return &r, nil
}

func (r *Registration) normalize() {
	if r.Version == 0 {
		r.Version = 1
	}
	if r.Landmarks == nil {
		r.Landmarks = []Landmark{}
	}
	if r.Regions == nil {
		r.Regions = []Region{}
	}
	if r.Shapes == nil {
		r.Shapes = []Shape{}
	}
	if r.Mode == "" {
		r.Mode = ModeLandmarks
	}
}

// Finish recomputes the affine in use, its RMS and the tool fields from the
// landmarks / auto result (the frontend's values are not trusted), and
// checks the regions.
func (r *Registration) Finish(appVersion string) error {
	r.normalize()
	if r.Mode != ModeLandmarks && r.Mode != ModeAuto {
		return apperr.Msg(fmt.Sprintf("未知的配准方式 %s。", r.Mode))
	}
	if r.Mode == ModeAuto && r.Auto == nil {
		r.Mode = ModeLandmarks
	}
	r.Affine, r.RMS, r.Tool, r.ToolVersion = nil, nil, "", ""
	if r.Mode == ModeAuto {
		a := r.Auto.Affine
		r.Affine = &a
		r.Tool, r.ToolVersion = r.Auto.Tool, r.Auto.Version
		if r.Tool == "" {
			r.Tool = "SimpleITK"
		}
	} else if a, err := FitAffine(r.Landmarks); err == nil {
		r.Affine = &a
		r.Tool, r.ToolVersion = LandmarkTool, appVersion
	}
	if r.Affine != nil {
		if rms, ok := RMS(*r.Affine, r.Landmarks); ok {
			r.RMS = &rms
		}
	}
	seen := map[string]bool{}
	ids := map[string]bool{}
	for _, g := range r.Regions {
		n := strings.TrimSpace(g.Name)
		if n == "" {
			return apperr.Msg("区域名称不能为空。")
		}
		if strings.EqualFold(n, regions.Unassigned) {
			return apperr.Msg("区域不能命名为 unassigned。")
		}
		if seen[n] {
			return apperr.Msg(fmt.Sprintf("区域名称 %s 重复了。", n))
		}
		seen[n], ids[g.ID] = true, true
	}
	for _, s := range r.Shapes {
		if !ids[s.Region] {
			return apperr.Msg("有图形属于不存在的区域。")
		}
	}
	return nil
}

// Save writes registration.json.
func Save(path string, r *Registration) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return apperr.New("配准文件写入失败。", err)
	}
	if err := fsutil.WriteJSON(path, r); err != nil {
		return apperr.New("配准文件写入失败。", err)
	}
	return nil
}

// ---------------------------------------------------------------- affine fit

// complete returns the landmark pairs with both sides.
func complete(ls []Landmark) []Landmark {
	out := make([]Landmark, 0, len(ls))
	for _, l := range ls {
		if l.MSI != nil && l.HE != nil {
			out = append(out, l)
		}
	}
	return out
}

// FitAffine is the least-squares affine MSI → H&E of the complete pairs
// (exact for 3 pairs). It needs ≥ 3 pairs not on one line.
func FitAffine(ls []Landmark) (Affine, error) {
	ps := complete(ls)
	if len(ps) < 3 {
		return Affine{}, apperr.Msg("至少需要 3 对标志点。")
	}
	// Normal equations: (XᵀX) p = Xᵀu, X rows (x, y, 1); centred for stability.
	var mx, my float64
	for _, p := range ps {
		mx += p.MSI[0]
		my += p.MSI[1]
	}
	n := float64(len(ps))
	mx, my = mx/n, my/n
	var sxx, sxy, syy float64
	var su, sv [3]float64
	for _, p := range ps {
		x, y := p.MSI[0]-mx, p.MSI[1]-my
		sxx += x * x
		sxy += x * y
		syy += y * y
		su[0] += x * p.HE[0]
		su[1] += y * p.HE[0]
		su[2] += p.HE[0]
		sv[0] += x * p.HE[1]
		sv[1] += y * p.HE[1]
		sv[2] += p.HE[1]
	}
	det := sxx*syy - sxy*sxy
	if math.Abs(det) < 1e-9*math.Max(1, sxx*syy) {
		return Affine{}, apperr.Msg("标志点几乎在一条直线上，无法计算仿射变换。")
	}
	solve := func(s [3]float64) [3]float64 {
		a := (syy*s[0] - sxy*s[1]) / det
		b := (sxx*s[1] - sxy*s[0]) / det
		c := s[2]/n - a*mx - b*my
		return [3]float64{a, b, c}
	}
	return Affine{solve(su), solve(sv)}, nil
}

// Residuals are the per-pair errors in MSI pixels: the H&E point mapped back
// to MSI, minus the MSI point (nil for incomplete pairs).
func Residuals(m Affine, ls []Landmark) ([]*float64, bool) {
	inv, ok := m.Inverse()
	if !ok {
		return nil, false
	}
	out := make([]*float64, len(ls))
	for i, l := range ls {
		if l.MSI == nil || l.HE == nil {
			continue
		}
		x, y := inv.Apply(l.HE[0], l.HE[1])
		d := math.Hypot(x-l.MSI[0], y-l.MSI[1])
		out[i] = &d
	}
	return out, true
}

// RMS of the residuals of the complete pairs.
func RMS(m Affine, ls []Landmark) (float64, bool) {
	rs, ok := Residuals(m, ls)
	if !ok {
		return 0, false
	}
	var s float64
	n := 0
	for _, r := range rs {
		if r != nil {
			s += *r * *r
			n++
		}
	}
	if n == 0 {
		return 0, false
	}
	return math.Sqrt(s / float64(n)), true
}

// ---------------------------------------------------------------- assignment

// inPolygon: even-odd ray casting over all rings (holes are rings inside).
func inPolygon(u, v float64, rings [][]Point) bool {
	in := false
	for _, ring := range rings {
		n := len(ring)
		for i, j := 0, n-1; i < n; j, i = i, i+1 {
			xi, yi, xj, yj := ring[i][0], ring[i][1], ring[j][0], ring[j][1]
			if (yi > v) != (yj > v) && u < (xj-xi)*(v-yi)/(yj-yi)+xi {
				in = !in
			}
		}
	}
	return in
}

// nearPath: within r of the polyline (a single point = a disc).
func nearPath(u, v float64, pts []Point, r float64) bool {
	r2 := r * r
	if len(pts) == 1 {
		dx, dy := u-pts[0][0], v-pts[0][1]
		return dx*dx+dy*dy <= r2
	}
	for i := 1; i < len(pts); i++ {
		ax, ay, bx, by := pts[i-1][0], pts[i-1][1], pts[i][0], pts[i][1]
		dx, dy := bx-ax, by-ay
		l2 := dx*dx + dy*dy
		t := 0.0
		if l2 > 0 {
			t = math.Max(0, math.Min(1, ((u-ax)*dx+(v-ay)*dy)/l2))
		}
		ex, ey := u-(ax+t*dx), v-(ay+t*dy)
		if ex*ex+ey*ey <= r2 {
			return true
		}
	}
	return false
}

// Contains reports whether the shape covers (u, v).
func (s *Shape) Contains(u, v float64) bool {
	switch s.Kind {
	case "polygon":
		return inPolygon(u, v, s.Rings)
	case "brush":
		return len(s.Points) > 0 && nearPath(u, v, s.Points, s.Radius)
	}
	return false
}

// Assign maps every data pixel centre through the affine and gives it the
// region of the last-drawn shape that contains it (later shapes are on top);
// pixels outside every shape stay unassigned.
func Assign(c *regions.Coords, r *Registration) (*regions.Assignment, error) {
	if r.Affine == nil {
		return nil, apperr.Msg("还没有配准：请先放置至少 3 对标志点，或运行自动配准。")
	}
	if len(r.Shapes) == 0 {
		return nil, apperr.Msg("还没有在 H&E 上画任何区域。")
	}
	if g := r.Grid; g != nil && (g.Width != c.Width || g.Height != c.Height || g.XMin != c.XMin || g.YMin != c.YMin) {
		return nil, apperr.Msg("配准是为另一份数据做的（像素网格不同），请重新配准。")
	}
	name := map[string]string{}
	a := &regions.Assignment{Labels: make([]string, len(c.X)), Colors: map[string]string{}}
	for _, g := range r.Regions {
		name[g.ID] = g.Name
		a.Order = append(a.Order, g.Name)
		if g.Color != "" {
			a.Colors[g.Name] = g.Color
		}
	}
	m := *r.Affine
	for i := range c.X {
		u, v := m.Apply(float64(c.X[i]-c.XMin), float64(c.Y[i]-c.YMin))
		for k := len(r.Shapes) - 1; k >= 0; k-- {
			if r.Shapes[k].Contains(u, v) {
				a.Labels[i] = name[r.Shapes[k].Region]
				break
			}
		}
	}
	hit := false
	for _, l := range a.Labels {
		if l != "" {
			hit = true
			break
		}
	}
	if !hit {
		return nil, apperr.Msg("画出的区域没有覆盖任何数据像素，请检查配准。")
	}
	return a, nil
}

// paletteColor is the colour of region i without its own colour.
func paletteColor(i int) string { return project.Palette[i%len(project.Palette)] }
