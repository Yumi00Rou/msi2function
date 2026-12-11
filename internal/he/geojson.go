package he

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"msi2function/internal/apperr"
)

type gjGeometry struct {
	Type        string          `json:"type"`
	Coordinates json.RawMessage `json:"coordinates"`
	Geometries  []gjGeometry    `json:"geometries"`
}

type gjFeature struct {
	Type       string         `json:"type"`
	Geometry   *gjGeometry    `json:"geometry"`
	Properties map[string]any `json:"properties"`
}

type gjCollection struct {
	Type     string      `json:"type"`
	Features []gjFeature `json:"features"`
}

// ReadGeoJSON reads QuPath annotations exported as GeoJSON: a
// FeatureCollection, a single Feature or an array of Features with Polygon /
// MultiPolygon geometries (holes kept) in original H&E pixels. The region
// name is properties.classification.name, else properties.name, else
// "annotation"; its colour is classification.color when given. Shapes of the
// same name form one region. IDs are "gj<n>" (regions) and "gjs<n>" (shapes).
func ReadGeoJSON(path string) ([]Region, []Shape, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, apperr.New("GeoJSON 文件打不开。", err)
	}
	return ParseGeoJSON(b)
}

// ParseGeoJSON is ReadGeoJSON on the file content.
func ParseGeoJSON(b []byte) ([]Region, []Shape, error) {
	b = []byte(strings.TrimPrefix(string(b), "\uFEFF"))
	var feats []gjFeature
	var probe struct {
		Type string `json:"type"`
	}
	trim := strings.TrimSpace(string(b))
	switch {
	case strings.HasPrefix(trim, "["):
		if err := json.Unmarshal(b, &feats); err != nil {
			return nil, nil, apperr.New("GeoJSON 格式不对。", err)
		}
	case json.Unmarshal(b, &probe) == nil && probe.Type == "FeatureCollection":
		var fc gjCollection
		if err := json.Unmarshal(b, &fc); err != nil {
			return nil, nil, apperr.New("GeoJSON 格式不对。", err)
		}
		feats = fc.Features
	case probe.Type == "Feature":
		var f gjFeature
		if err := json.Unmarshal(b, &f); err != nil {
			return nil, nil, apperr.New("GeoJSON 格式不对。", err)
		}
		feats = []gjFeature{f}
	default:
		return nil, nil, apperr.Msg("GeoJSON 格式不对：需要 FeatureCollection（QuPath 导出的标注）。")
	}
	var rs []Region
	var shapes []Shape
	byName := map[string]string{}
	for _, f := range feats {
		if f.Geometry == nil {
			continue
		}
		name, col := featureName(f.Properties)
		polys, err := polygonsOf(*f.Geometry)
		if err != nil {
			return nil, nil, err
		}
		if len(polys) == 0 {
			continue
		}
		id, ok := byName[name]
		if !ok {
			id = fmt.Sprintf("gj%d", len(rs)+1)
			if col == "" {
				col = paletteColor(len(rs))
			}
			rs = append(rs, Region{ID: id, Name: name, Color: col})
			byName[name] = id
		}
		for _, p := range polys {
			shapes = append(shapes, Shape{ID: fmt.Sprintf("gjs%d", len(shapes)+1), Region: id, Kind: "polygon", Rings: p})
		}
	}
	if len(shapes) == 0 {
		return nil, nil, apperr.Msg("GeoJSON 里没有多边形（Polygon / MultiPolygon）。")
	}
	return rs, shapes, nil
}

func featureName(props map[string]any) (string, string) {
	name, col := "", ""
	if c, ok := props["classification"].(map[string]any); ok {
		if n, ok := c["name"].(string); ok {
			name = strings.TrimSpace(n)
		}
		col = colorOf(c["color"])
		if col == "" {
			col = colorOf(c["colorRGB"])
		}
	}
	if name == "" {
		if n, ok := props["name"].(string); ok {
			name = strings.TrimSpace(n)
		}
	}
	if name == "" || strings.EqualFold(name, "unassigned") {
		name = "annotation"
	}
	return name, col
}

// colorOf reads QuPath's [r, g, b] or a packed (A)RGB integer.
func colorOf(v any) string {
	switch c := v.(type) {
	case []any:
		if len(c) >= 3 {
			var rgb [3]int
			for i := range 3 {
				f, ok := c[i].(float64)
				if !ok {
					return ""
				}
				rgb[i] = max(0, min(255, int(f)))
			}
			return fmt.Sprintf("#%02X%02X%02X", rgb[0], rgb[1], rgb[2])
		}
	case float64:
		n := uint32(int64(c))
		return fmt.Sprintf("#%02X%02X%02X", (n>>16)&255, (n>>8)&255, n&255)
	}
	return ""
}

// polygonsOf returns the polygons (each a list of rings) of a geometry;
// other geometry types (points, lines) give none.
func polygonsOf(g gjGeometry) ([][][]Point, error) {
	bad := func(err error) error { return apperr.New("GeoJSON 的坐标格式不对。", err) }
	switch g.Type {
	case "Polygon":
		var rings [][]Point
		if err := json.Unmarshal(g.Coordinates, &rings); err != nil {
			return nil, bad(err)
		}
		if p := cleanRings(rings); p != nil {
			return [][][]Point{p}, nil
		}
		return nil, nil
	case "MultiPolygon":
		var polys [][][]Point
		if err := json.Unmarshal(g.Coordinates, &polys); err != nil {
			return nil, bad(err)
		}
		var out [][][]Point
		for _, p := range polys {
			if c := cleanRings(p); c != nil {
				out = append(out, c)
			}
		}
		return out, nil
	case "GeometryCollection":
		var out [][][]Point
		for _, sub := range g.Geometries {
			p, err := polygonsOf(sub)
			if err != nil {
				return nil, err
			}
			out = append(out, p...)
		}
		return out, nil
	}
	return nil, nil
}

// cleanRings drops the repeated closing point and degenerate rings; nil
// when the outline is degenerate.
func cleanRings(rings [][]Point) [][]Point {
	var out [][]Point
	for i, r := range rings {
		if n := len(r); n > 1 && r[0] == r[n-1] {
			r = r[:n-1]
		}
		if len(r) < 3 {
			if i == 0 {
				return nil
			}
			continue
		}
		out = append(out, r)
	}
	return out
}
