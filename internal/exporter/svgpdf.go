package exporter

import (
	"bytes"
	"compress/zlib"
	"crypto/sha1"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"image"
	"io"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

// SVGToPDF converts an SVG document to a one-page vector PDF of the same
// physical size (1 CSS px = 0.75 pt).
//
// It covers the subset the app's charts and the browser-side figure export
// produce: svg (nested, viewBox), g, rect (rx), line, polyline, polygon,
// circle, ellipse, path (all commands incl. arcs), text/tspan and image
// (PNG/JPEG data URIs); fill, stroke, stroke-width, opacity, fill-/stroke-
// opacity, stroke-dasharray, linecap/linejoin, font-size, font-weight,
// text-anchor and transform, as attributes or in style="". Gradients,
// filters, masks, clip paths and CSS classes are ignored.
//
// Text uses the PDF base fonts: Helvetica for Latin text and the Adobe
// STSong-Light CID font (UniGB-UCS2-H) for Chinese, Greek and symbols, so no
// font file is embedded and the PDF stays small and editable in Illustrator.
func SVGToPDF(svg []byte) ([]byte, error) {
	root, err := parseSVG(svg)
	if err != nil {
		return nil, err
	}
	w, h := length(root.attr["width"], 0), length(root.attr["height"], 0)
	vb := numbers(root.attr["viewBox"])
	if (w <= 0 || h <= 0) && len(vb) == 4 {
		w, h = vb[2], vb[3]
	}
	if w <= 0 || h <= 0 {
		w, h = 800, 600
	}
	c := &canvas{gs: map[string]string{}, imgs: map[string]*pdfImage{}}
	base := mat{0.75, 0, 0, -0.75, 0, h * 0.75}
	c.drawSVG(root, base, defaultStyle(), w, h, true)
	return c.document(w*0.75, h*0.75)
}

// ------------------------------------------------------------------ parse

type node struct {
	name     string
	attr     map[string]string
	children []*node
	text     string // character data directly inside (text / tspan)
}

func parseSVG(b []byte) (*node, error) {
	dec := xml.NewDecoder(bytes.NewReader(b))
	dec.Strict = false
	dec.AutoClose = xml.HTMLAutoClose
	dec.Entity = xml.HTMLEntity
	var stack []*node
	var root *node
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("svg: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			n := &node{name: t.Name.Local, attr: map[string]string{}}
			for _, a := range t.Attr {
				n.attr[a.Name.Local] = a.Value
			}
			if len(stack) > 0 {
				p := stack[len(stack)-1]
				p.children = append(p.children, n)
			} else if root == nil {
				root = n
			}
			stack = append(stack, n)
		case xml.EndElement:
			if len(stack) > 0 {
				stack = stack[:len(stack)-1]
			}
		case xml.CharData:
			if len(stack) > 0 {
				n := stack[len(stack)-1]
				if n.name == "text" || n.name == "tspan" {
					n.text += string(t)
					// keep order with tspans: a pseudo child holds the text
					n.children = append(n.children, &node{name: "#text", text: string(t)})
				}
			}
		}
	}
	if root == nil || root.name != "svg" {
		return nil, errors.New("svg: no <svg> root element")
	}
	return root, nil
}

// ------------------------------------------------------------------ geometry

// mat maps (x, y) to (a x + c y + e, b x + d y + f), like PDF "cm".
type mat [6]float64

var identity = mat{1, 0, 0, 1, 0, 0}

// then returns m ∘ n: apply n first, then m.
func (m mat) then(n mat) mat {
	return mat{
		m[0]*n[0] + m[2]*n[1], m[1]*n[0] + m[3]*n[1],
		m[0]*n[2] + m[2]*n[3], m[1]*n[2] + m[3]*n[3],
		m[0]*n[4] + m[2]*n[5] + m[4], m[1]*n[4] + m[3]*n[5] + m[5],
	}
}

func parseTransform(s string) mat {
	m := identity
	for s = strings.TrimSpace(s); s != ""; s = strings.TrimSpace(s) {
		open := strings.IndexByte(s, '(')
		cl := strings.IndexByte(s, ')')
		if open < 0 || cl < open {
			break
		}
		name := strings.Trim(strings.TrimSpace(s[:open]), ",")
		v := numbers(s[open+1 : cl])
		s = s[cl+1:]
		arg := func(i int, d float64) float64 {
			if i < len(v) {
				return v[i]
			}
			return d
		}
		var t mat
		switch name {
		case "matrix":
			if len(v) < 6 {
				continue
			}
			t = mat{v[0], v[1], v[2], v[3], v[4], v[5]}
		case "translate":
			t = mat{1, 0, 0, 1, arg(0, 0), arg(1, 0)}
		case "scale":
			sx := arg(0, 1)
			t = mat{sx, 0, 0, arg(1, sx), 0, 0}
		case "rotate":
			a := arg(0, 0) * math.Pi / 180
			cx, cy := arg(1, 0), arg(2, 0)
			r := mat{math.Cos(a), math.Sin(a), -math.Sin(a), math.Cos(a), 0, 0}
			t = mat{1, 0, 0, 1, cx, cy}.then(r).then(mat{1, 0, 0, 1, -cx, -cy})
		case "skewX":
			t = mat{1, 0, math.Tan(arg(0, 0) * math.Pi / 180), 1, 0, 0}
		case "skewY":
			t = mat{1, math.Tan(arg(0, 0) * math.Pi / 180), 0, 1, 0, 0}
		default:
			continue
		}
		m = m.then(t)
	}
	return m
}

// numbers reads every number in s ("1,2 -3.5e2.5" -> 1 2 -350 0.5).
func numbers(s string) []float64 {
	var out []float64
	p := pathScanner{s: s}
	for {
		p.skipSep()
		if p.i >= len(p.s) {
			break
		}
		v, ok := p.number()
		if !ok {
			p.i++
			continue
		}
		out = append(out, v)
	}
	return out
}

// length parses "12", "12px", "9pt"; anything else (%, em, "auto") gives def.
func length(s string, def float64) float64 {
	s = strings.TrimSpace(s)
	k := 1.0
	switch {
	case strings.HasSuffix(s, "px"):
		s = s[:len(s)-2]
	case strings.HasSuffix(s, "pt"):
		s, k = s[:len(s)-2], 4.0/3
	case strings.HasSuffix(s, "%"), strings.HasSuffix(s, "em"):
		return def
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil {
		return def
	}
	return v * k
}

// ------------------------------------------------------------------ style

type paint struct {
	none    bool
	r, g, b float64
	a       float64
}

type style struct {
	fill, stroke               paint
	strokeWidth                float64
	opacity                    float64
	fillOpacity, strokeOpacity float64
	fontSize                   float64
	bold                       bool
	anchor                     string
	dash                       []float64
	cap, join                  int
	display                    bool
}

func defaultStyle() style {
	return style{fill: paint{a: 1}, stroke: paint{none: true}, strokeWidth: 1, opacity: 1, fillOpacity: 1, strokeOpacity: 1, fontSize: 16, anchor: "start", display: true}
}

func (n *node) props() map[string]string {
	p := map[string]string{}
	for k, v := range n.attr {
		p[k] = v
	}
	for _, decl := range strings.Split(n.attr["style"], ";") {
		if i := strings.IndexByte(decl, ':'); i > 0 {
			p[strings.TrimSpace(strings.ToLower(decl[:i]))] = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(decl[i+1:]), "!important"))
		}
	}
	return p
}

func (s style) apply(n *node) style {
	p := n.props()
	s.opacity = 1 // opacity is not inherited; group opacity is folded into children below
	if v, ok := p["fill"]; ok {
		s.fill = parsePaint(v, s.fill)
	}
	if v, ok := p["stroke"]; ok {
		s.stroke = parsePaint(v, s.stroke)
	}
	if v, ok := p["stroke-width"]; ok {
		s.strokeWidth = length(v, s.strokeWidth)
	}
	if v, ok := p["opacity"]; ok {
		s.opacity = clamp01(length(v, 1))
	}
	if v, ok := p["fill-opacity"]; ok {
		s.fillOpacity = clamp01(length(v, 1))
	}
	if v, ok := p["stroke-opacity"]; ok {
		s.strokeOpacity = clamp01(length(v, 1))
	}
	if v, ok := p["font-size"]; ok {
		s.fontSize = length(v, s.fontSize)
	}
	if v, ok := p["font-weight"]; ok {
		w, err := strconv.Atoi(strings.TrimSpace(v))
		s.bold = v == "bold" || v == "bolder" || (err == nil && w >= 600)
	}
	if v, ok := p["text-anchor"]; ok {
		s.anchor = strings.TrimSpace(v)
	}
	if v, ok := p["stroke-dasharray"]; ok {
		if strings.TrimSpace(v) == "none" {
			s.dash = nil
		} else {
			s.dash = numbers(v)
		}
	}
	if v, ok := p["stroke-linecap"]; ok {
		s.cap = map[string]int{"butt": 0, "round": 1, "square": 2}[strings.TrimSpace(v)]
	}
	if v, ok := p["stroke-linejoin"]; ok {
		s.join = map[string]int{"miter": 0, "round": 1, "bevel": 2}[strings.TrimSpace(v)]
	}
	if p["display"] == "none" || p["visibility"] == "hidden" {
		s.display = false
	}
	return s
}

func clamp01(v float64) float64 { return math.Max(0, math.Min(1, v)) }

var namedColors = map[string][3]float64{
	"black": {0, 0, 0}, "white": {255, 255, 255}, "red": {255, 0, 0}, "green": {0, 128, 0},
	"blue": {0, 0, 255}, "gray": {128, 128, 128}, "grey": {128, 128, 128}, "orange": {255, 165, 0},
	"yellow": {255, 255, 0}, "purple": {128, 0, 128}, "silver": {192, 192, 192}, "navy": {0, 0, 128},
	"teal": {0, 128, 128}, "maroon": {128, 0, 0}, "lightgray": {211, 211, 211}, "darkgray": {169, 169, 169},
}

func parsePaint(v string, cur paint) paint {
	v = strings.TrimSpace(strings.ToLower(v))
	switch {
	case v == "none" || v == "transparent" || strings.HasPrefix(v, "url("):
		return paint{none: true}
	case v == "inherit" || v == "currentcolor" || v == "":
		return cur
	case strings.HasPrefix(v, "#"):
		h := v[1:]
		if len(h) == 3 || len(h) == 4 {
			var e strings.Builder
			for _, c := range h {
				e.WriteRune(c)
				e.WriteRune(c)
			}
			h = e.String()
		}
		if len(h) != 6 && len(h) != 8 {
			return cur
		}
		raw, err := hex.DecodeString(h)
		if err != nil {
			return cur
		}
		p := paint{r: float64(raw[0]) / 255, g: float64(raw[1]) / 255, b: float64(raw[2]) / 255, a: 1}
		if len(raw) == 4 {
			p.a = float64(raw[3]) / 255
		}
		return p
	case strings.HasPrefix(v, "rgb"):
		i, j := strings.IndexByte(v, '('), strings.LastIndexByte(v, ')')
		if i < 0 || j < i {
			return cur
		}
		parts := strings.FieldsFunc(v[i+1:j], func(r rune) bool { return r == ',' || r == ' ' || r == '/' })
		if len(parts) < 3 {
			return cur
		}
		ch := func(s string) float64 {
			if strings.HasSuffix(s, "%") {
				f, _ := strconv.ParseFloat(strings.TrimSuffix(s, "%"), 64)
				return clamp01(f / 100)
			}
			f, _ := strconv.ParseFloat(s, 64)
			return clamp01(f / 255)
		}
		p := paint{r: ch(parts[0]), g: ch(parts[1]), b: ch(parts[2]), a: 1}
		if len(parts) > 3 {
			s := parts[3]
			if strings.HasSuffix(s, "%") {
				f, _ := strconv.ParseFloat(strings.TrimSuffix(s, "%"), 64)
				p.a = clamp01(f / 100)
			} else {
				f, _ := strconv.ParseFloat(s, 64)
				p.a = clamp01(f)
			}
		}
		return p
	}
	if c, ok := namedColors[v]; ok {
		return paint{r: c[0] / 255, g: c[1] / 255, b: c[2] / 255, a: 1}
	}
	return cur
}

// ------------------------------------------------------------------ drawing

type pdfImage struct {
	name   string
	w, h   int
	rgb    []byte
	alpha  []byte // nil when opaque
	objRGB int
}

type canvas struct {
	out     bytes.Buffer
	gs      map[string]string
	imgs    map[string]*pdfImage
	imgList []*pdfImage
}

func ff(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return "0"
	}
	v = math.Round(v*1000) / 1000
	if v == 0 {
		return "0"
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func (c *canvas) printf(format string, a ...any) { fmt.Fprintf(&c.out, format, a...) }

func (c *canvas) cm(m mat) {
	c.printf("%s %s %s %s %s %s cm\n", ff(m[0]), ff(m[1]), ff(m[2]), ff(m[3]), ff(m[4]), ff(m[5]))
}

func (c *canvas) extGState(fa, sa float64) {
	if fa >= 1 && sa >= 1 {
		return
	}
	key := ff(fa) + "/" + ff(sa)
	name, ok := c.gs[key]
	if !ok {
		name = "GS" + strconv.Itoa(len(c.gs))
		c.gs[key] = name
	}
	c.printf("/%s gs\n", name)
}

// drawSVG handles the root and nested <svg> viewports.
func (c *canvas) drawSVG(n *node, parent mat, st style, pw, ph float64, root bool) {
	st = st.apply(n)
	if !st.display {
		return
	}
	m := parent
	if !root {
		x, y := length(n.attr["x"], 0), length(n.attr["y"], 0)
		m = m.then(mat{1, 0, 0, 1, x, y})
	}
	w, h := length(n.attr["width"], pw), length(n.attr["height"], ph)
	if vb := numbers(n.attr["viewBox"]); len(vb) == 4 && vb[2] > 0 && vb[3] > 0 {
		sx, sy := w/vb[2], h/vb[3]
		var tx, ty float64
		if strings.TrimSpace(n.attr["preserveAspectRatio"]) != "none" {
			s := math.Min(sx, sy)
			tx, ty = (w-vb[2]*s)/2, (h-vb[3]*s)/2
			sx, sy = s, s
		}
		m = m.then(mat{sx, 0, 0, sy, tx - vb[0]*sx, ty - vb[1]*sy})
	}
	c.children(n, m, st)
}

func (c *canvas) children(n *node, m mat, st style) {
	for _, ch := range n.children {
		c.draw(ch, m, st)
	}
}

func (c *canvas) draw(n *node, parent mat, inh style) {
	switch n.name {
	case "#text", "title", "desc", "defs", "style", "metadata", "clipPath", "mask", "linearGradient", "radialGradient", "pattern", "symbol", "filter", "marker", "script":
		return
	case "svg":
		c.drawSVG(n, parent, inh, 0, 0, false)
		return
	}
	st := inh.apply(n)
	if !st.display {
		return
	}
	m := parent
	if t, ok := n.attr["transform"]; ok {
		m = m.then(parseTransform(t))
	}
	if n.name == "g" || n.name == "a" || n.name == "switch" {
		gst := st
		gst.fillOpacity *= st.opacity
		gst.strokeOpacity *= st.opacity
		c.children(n, m, gst)
		return
	}
	a := func(k string) float64 { return length(n.attr[k], 0) }
	var path string
	switch n.name {
	case "rect":
		x, y, w, h := a("x"), a("y"), a("width"), a("height")
		if w <= 0 || h <= 0 {
			return
		}
		rx, ry := a("rx"), a("ry")
		if rx == 0 {
			rx = ry
		}
		if ry == 0 {
			ry = rx
		}
		path = rectPath(x, y, w, h, math.Min(rx, w/2), math.Min(ry, h/2))
	case "line":
		path = "M" + ff(a("x1")) + " " + ff(a("y1")) + " L" + ff(a("x2")) + " " + ff(a("y2"))
		st.fill.none = true
	case "polyline", "polygon":
		v := numbers(n.attr["points"])
		if len(v) < 4 {
			return
		}
		var b strings.Builder
		for i := 0; i+1 < len(v); i += 2 {
			if i == 0 {
				b.WriteString("M")
			} else {
				b.WriteString(" L")
			}
			b.WriteString(ff(v[i]) + " " + ff(v[i+1]))
		}
		if n.name == "polygon" {
			b.WriteString(" Z")
		}
		path = b.String()
	case "circle":
		r := a("r")
		if r <= 0 {
			return
		}
		path = ellipsePath(a("cx"), a("cy"), r, r)
	case "ellipse":
		rx, ry := a("rx"), a("ry")
		if rx <= 0 || ry <= 0 {
			return
		}
		path = ellipsePath(a("cx"), a("cy"), rx, ry)
	case "path":
		path = n.attr["d"]
	case "text":
		c.text(n, m, st)
		return
	case "image":
		c.image(n, m, st)
		return
	default:
		// unknown container: draw its children
		c.children(n, m, st)
		return
	}
	c.shape(path, m, st)
}

func rectPath(x, y, w, h, rx, ry float64) string {
	if rx <= 0 || ry <= 0 {
		return fmt.Sprintf("M%s %s H%s V%s H%s Z", ff(x), ff(y), ff(x+w), ff(y+h), ff(x))
	}
	return fmt.Sprintf("M%s %s H%s A%s %s 0 0 1 %s %s V%s A%s %s 0 0 1 %s %s H%s A%s %s 0 0 1 %s %s V%s A%s %s 0 0 1 %s %s Z",
		ff(x+rx), ff(y), ff(x+w-rx), ff(rx), ff(ry), ff(x+w), ff(y+ry), ff(y+h-ry), ff(rx), ff(ry), ff(x+w-rx), ff(y+h),
		ff(x+rx), ff(rx), ff(ry), ff(x), ff(y+h-ry), ff(y+ry), ff(rx), ff(ry), ff(x+rx), ff(y))
}

func ellipsePath(cx, cy, rx, ry float64) string {
	return fmt.Sprintf("M%s %s A%s %s 0 1 0 %s %s A%s %s 0 1 0 %s %s Z",
		ff(cx-rx), ff(cy), ff(rx), ff(ry), ff(cx+rx), ff(cy), ff(rx), ff(ry), ff(cx-rx), ff(cy))
}

func (c *canvas) shape(d string, m mat, st style) {
	ops := pathOps(d)
	if ops == "" {
		return
	}
	fill := !st.fill.none
	stroke := !st.stroke.none && st.strokeWidth > 0
	if !fill && !stroke {
		return
	}
	c.printf("q\n")
	c.cm(m)
	c.extGState(st.fill.a*st.fillOpacity*st.opacity, st.stroke.a*st.strokeOpacity*st.opacity)
	if fill {
		c.printf("%s %s %s rg\n", ff(st.fill.r), ff(st.fill.g), ff(st.fill.b))
	}
	if stroke {
		c.printf("%s %s %s RG %s w %d J %d j\n", ff(st.stroke.r), ff(st.stroke.g), ff(st.stroke.b), ff(st.strokeWidth), st.cap, st.join)
		if len(st.dash) > 0 {
			parts := make([]string, len(st.dash))
			for i, v := range st.dash {
				parts[i] = ff(v)
			}
			c.printf("[%s] 0 d\n", strings.Join(parts, " "))
		}
	}
	c.out.WriteString(ops)
	switch {
	case fill && stroke:
		c.printf("B\n")
	case fill:
		c.printf("f\n")
	default:
		c.printf("S\n")
	}
	c.printf("Q\n")
}

// ------------------------------------------------------------------ path data

type pathScanner struct {
	s string
	i int
}

func (p *pathScanner) skipSep() {
	for p.i < len(p.s) && strings.IndexByte(" \t\r\n,", p.s[p.i]) >= 0 {
		p.i++
	}
}

func (p *pathScanner) number() (float64, bool) {
	p.skipSep()
	start := p.i
	if p.i < len(p.s) && (p.s[p.i] == '+' || p.s[p.i] == '-') {
		p.i++
	}
	digits, dot := false, false
	for p.i < len(p.s) {
		ch := p.s[p.i]
		if ch >= '0' && ch <= '9' {
			digits = true
		} else if ch == '.' && !dot {
			dot = true
		} else {
			break
		}
		p.i++
	}
	if digits && p.i < len(p.s) && (p.s[p.i] == 'e' || p.s[p.i] == 'E') {
		j := p.i + 1
		if j < len(p.s) && (p.s[j] == '+' || p.s[j] == '-') {
			j++
		}
		if j < len(p.s) && p.s[j] >= '0' && p.s[j] <= '9' {
			for j < len(p.s) && p.s[j] >= '0' && p.s[j] <= '9' {
				j++
			}
			p.i = j
		}
	}
	if !digits {
		p.i = start
		return 0, false
	}
	v, err := strconv.ParseFloat(p.s[start:p.i], 64)
	return v, err == nil
}

func (p *pathScanner) flag() (bool, bool) {
	p.skipSep()
	if p.i < len(p.s) && (p.s[p.i] == '0' || p.s[p.i] == '1') {
		p.i++
		return p.s[p.i-1] == '1', true
	}
	return false, false
}

// pathOps turns SVG path data into PDF path operators (m l c h).
func pathOps(d string) string {
	var b strings.Builder
	p := pathScanner{s: d}
	var cx, cy, sx, sy float64 // current point, subpath start
	var lcx, lcy float64       // last control point (for S / T)
	var lastCmd byte           // previous command letter (upper case)
	cmd := byte(0)
	moveTo := func(x, y float64) { b.WriteString(ff(x) + " " + ff(y) + " m\n"); cx, cy, sx, sy = x, y, x, y }
	lineTo := func(x, y float64) { b.WriteString(ff(x) + " " + ff(y) + " l\n"); cx, cy = x, y }
	curveTo := func(x1, y1, x2, y2, x, y float64) {
		b.WriteString(ff(x1) + " " + ff(y1) + " " + ff(x2) + " " + ff(y2) + " " + ff(x) + " " + ff(y) + " c\n")
		lcx, lcy, cx, cy = x2, y2, x, y
	}
	for {
		p.skipSep()
		if p.i >= len(p.s) {
			break
		}
		ch := p.s[p.i]
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') {
			cmd = ch
			p.i++
			if cmd == 'Z' || cmd == 'z' {
				b.WriteString("h\n")
				cx, cy = sx, sy
				lastCmd = 'Z'
				continue
			}
		} else if cmd == 0 {
			return ""
		}
		rel := cmd >= 'a'
		up := cmd &^ 0x20
		ox, oy := 0.0, 0.0
		if rel {
			ox, oy = cx, cy
		}
		num := func() (float64, bool) { return p.number() }
		ok := true
		switch up {
		case 'M':
			x, ok1 := num()
			y, ok2 := num()
			if ok = ok1 && ok2; ok {
				moveTo(ox+x, oy+y)
				// further pairs are implicit line-tos
				if rel {
					cmd = 'l'
				} else {
					cmd = 'L'
				}
			}
		case 'L':
			x, ok1 := num()
			y, ok2 := num()
			if ok = ok1 && ok2; ok {
				lineTo(ox+x, oy+y)
			}
		case 'H':
			x, ok1 := num()
			if ok = ok1; ok {
				lineTo(ox+x, cy)
			}
		case 'V':
			y, ok1 := num()
			if ok = ok1; ok {
				if rel {
					lineTo(cx, cy+y)
				} else {
					lineTo(cx, y)
				}
			}
		case 'C':
			v := make([]float64, 6)
			for i := range v {
				var o bool
				if v[i], o = num(); !o {
					ok = false
				}
			}
			if ok {
				curveTo(ox+v[0], oy+v[1], ox+v[2], oy+v[3], ox+v[4], oy+v[5])
			}
		case 'S':
			v := make([]float64, 4)
			for i := range v {
				var o bool
				if v[i], o = num(); !o {
					ok = false
				}
			}
			if ok {
				x1, y1 := cx, cy
				if lastCmd == 'C' || lastCmd == 'S' {
					x1, y1 = 2*cx-lcx, 2*cy-lcy
				}
				curveTo(x1, y1, ox+v[0], oy+v[1], ox+v[2], oy+v[3])
			}
		case 'Q', 'T':
			var qx, qy, x, y float64
			if up == 'Q' {
				v := make([]float64, 4)
				for i := range v {
					var o bool
					if v[i], o = num(); !o {
						ok = false
					}
				}
				qx, qy, x, y = ox+v[0], oy+v[1], ox+v[2], oy+v[3]
			} else {
				var o1, o2 bool
				x, o1 = num()
				y, o2 = num()
				ok = o1 && o2
				x, y = ox+x, oy+y
				qx, qy = cx, cy
				if lastCmd == 'Q' || lastCmd == 'T' {
					qx, qy = 2*cx-lcx, 2*cy-lcy
				}
			}
			if ok {
				x0, y0 := cx, cy
				curveTo(x0+2.0/3*(qx-x0), y0+2.0/3*(qy-y0), x+2.0/3*(qx-x), y+2.0/3*(qy-y), x, y)
				lcx, lcy = qx, qy
			}
		case 'A':
			rx, o1 := num()
			ry, o2 := num()
			rot, o3 := num()
			large, o4 := p.flag()
			sweep, o5 := p.flag()
			x, o6 := num()
			y, o7 := num()
			if ok = o1 && o2 && o3 && o4 && o5 && o6 && o7; ok {
				arcTo(cx, cy, rx, ry, rot, large, sweep, ox+x, oy+y, curveTo, lineTo)
			}
		default:
			ok = false
		}
		if !ok {
			break
		}
		lastCmd = up
	}
	return b.String()
}

// arcTo converts an SVG elliptical arc to cubic Béziers (SVG 1.1 F.6).
func arcTo(x1, y1, rx, ry, rotDeg float64, large, sweep bool, x2, y2 float64,
	curve func(x1, y1, x2, y2, x, y float64), line func(x, y float64)) {
	if x1 == x2 && y1 == y2 {
		return
	}
	rx, ry = math.Abs(rx), math.Abs(ry)
	if rx == 0 || ry == 0 {
		line(x2, y2)
		return
	}
	phi := rotDeg * math.Pi / 180
	cos, sin := math.Cos(phi), math.Sin(phi)
	dx, dy := (x1-x2)/2, (y1-y2)/2
	x1p := cos*dx + sin*dy
	y1p := -sin*dx + cos*dy
	lam := x1p*x1p/(rx*rx) + y1p*y1p/(ry*ry)
	if lam > 1 {
		s := math.Sqrt(lam)
		rx, ry = rx*s, ry*s
	}
	num := rx*rx*ry*ry - rx*rx*y1p*y1p - ry*ry*x1p*x1p
	den := rx*rx*y1p*y1p + ry*ry*x1p*x1p
	co := 0.0
	if den > 0 && num > 0 {
		co = math.Sqrt(num / den)
	}
	if large == sweep {
		co = -co
	}
	cxp, cyp := co*rx*y1p/ry, -co*ry*x1p/rx
	cx := cos*cxp - sin*cyp + (x1+x2)/2
	cy := sin*cxp + cos*cyp + (y1+y2)/2
	ang := func(ux, uy, vx, vy float64) float64 {
		a := math.Atan2(ux*vy-uy*vx, ux*vx+uy*vy)
		return a
	}
	t1 := ang(1, 0, (x1p-cxp)/rx, (y1p-cyp)/ry)
	dt := ang((x1p-cxp)/rx, (y1p-cyp)/ry, (-x1p-cxp)/rx, (-y1p-cyp)/ry)
	if !sweep && dt > 0 {
		dt -= 2 * math.Pi
	} else if sweep && dt < 0 {
		dt += 2 * math.Pi
	}
	n := int(math.Ceil(math.Abs(dt) / (math.Pi / 2)))
	if n < 1 {
		n = 1
	}
	step := dt / float64(n)
	k := 4.0 / 3 * math.Tan(step/4)
	pt := func(t float64) (float64, float64, float64, float64) {
		ex, ey := rx*math.Cos(t), ry*math.Sin(t)
		dxx, dyy := -rx*math.Sin(t), ry*math.Cos(t)
		return cos*ex - sin*ey + cx, sin*ex + cos*ey + cy, cos*dxx - sin*dyy, sin*dxx + cos*dyy
	}
	t := t1
	for i := 0; i < n; i++ {
		ax, ay, adx, ady := pt(t)
		bx, by, bdx, bdy := pt(t + step)
		if i == n-1 {
			bx, by = x2, y2
		}
		curve(ax+k*adx, ay+k*ady, bx-k*bdx, by-k*bdy, bx, by)
		t += step
	}
}

// ------------------------------------------------------------------ text

// helvetica holds the Helvetica advance widths (1/1000 em) for 32..126.
var helvetica = [95]int{
	278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
	1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
	333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
	556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
}

// winAnsi maps the non-Latin-1 characters of WinAnsiEncoding.
var winAnsi = map[rune]byte{
	'€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89,
	'Š': 0x8A, '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
	'–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F,
}

func ansiByte(r rune) (byte, bool) {
	if r >= 32 && r < 127 || r >= 0xA0 && r <= 0xFF {
		return byte(r), true
	}
	if b, ok := winAnsi[r]; ok {
		return b, true
	}
	switch r {
	case '−', '‐', '‑', '‒': // minus and hyphens: the CID font has no U+2212
		return '-', true
	case ' ', ' ', ' ', ' ', ' ':
		return ' ', true
	}
	return 0, false
}

func charWidth(r rune, cjk bool) float64 {
	if cjk {
		if r < 0x2E80 { // Greek, symbols: narrower in STSong
			return 0.6
		}
		return 1
	}
	if r >= 32 && r < 127 {
		return float64(helvetica[r-32]) / 1000
	}
	return 0.556
}

type textRun struct {
	s   []rune
	cjk bool
}

func splitRuns(s string) []textRun {
	var runs []textRun
	for _, r := range s {
		_, ansi := ansiByte(r)
		cjk := !ansi
		if len(runs) == 0 || runs[len(runs)-1].cjk != cjk {
			runs = append(runs, textRun{cjk: cjk})
		}
		runs[len(runs)-1].s = append(runs[len(runs)-1].s, r)
	}
	return runs
}

func textContent(n *node) string {
	var b strings.Builder
	var walk func(*node)
	walk = func(n *node) {
		for _, ch := range n.children {
			if ch.name == "#text" {
				b.WriteString(ch.text)
			} else if ch.name == "tspan" {
				walk(ch)
			}
		}
	}
	walk(n)
	return strings.Join(strings.Fields(b.String()), " ")
}

func (c *canvas) text(n *node, m mat, st style) {
	s := textContent(n)
	if s == "" || st.fill.none || st.fontSize <= 0 {
		return
	}
	x, y := firstNum(n.attr["x"]), firstNum(n.attr["y"])
	x += firstNum(n.attr["dx"])
	y += firstNum(n.attr["dy"])
	runs := splitRuns(s)
	total := 0.0
	widths := make([]float64, len(runs))
	for i, r := range runs {
		for _, ch := range r.s {
			widths[i] += charWidth(ch, r.cjk) * st.fontSize
		}
		if st.bold && !r.cjk {
			widths[i] *= 1.05
		}
		total += widths[i]
	}
	switch st.anchor {
	case "middle":
		x -= total / 2
	case "end":
		x -= total
	}
	c.printf("q\n")
	c.cm(m)
	c.extGState(st.fill.a*st.fillOpacity*st.opacity, 1)
	c.printf("%s %s %s rg\nBT\n", ff(st.fill.r), ff(st.fill.g), ff(st.fill.b))
	for i, r := range runs {
		font := "F1"
		if st.bold {
			font = "F2"
		}
		var hexs strings.Builder
		if r.cjk {
			font = "F3"
			for _, ch := range r.s {
				u := utf16.Encode([]rune{ch})
				if len(u) != 1 {
					u = []uint16{'?'}
				}
				fmt.Fprintf(&hexs, "%04X", u[0])
			}
		} else {
			for _, ch := range r.s {
				b, _ := ansiByte(ch)
				fmt.Fprintf(&hexs, "%02X", b)
			}
		}
		c.printf("/%s %s Tf 1 0 0 -1 %s %s Tm <%s> Tj\n", font, ff(st.fontSize), ff(x), ff(y), hexs.String())
		x += widths[i]
	}
	c.printf("ET\nQ\n")
}

func firstNum(s string) float64 {
	v := numbers(s)
	if len(v) == 0 {
		return 0
	}
	return v[0]
}

// ------------------------------------------------------------------ images

func (c *canvas) image(n *node, m mat, st style) {
	href := n.attr["href"]
	if href == "" {
		return
	}
	sum := sha1.Sum([]byte(href))
	key := hex.EncodeToString(sum[:])
	im, ok := c.imgs[key]
	if !ok {
		img, err := decodeDataURI(href)
		if err != nil {
			return
		}
		im = rasterize(img)
		im.name = "Im" + strconv.Itoa(len(c.imgList))
		c.imgs[key] = im
		c.imgList = append(c.imgList, im)
	}
	x, y := length(n.attr["x"], 0), length(n.attr["y"], 0)
	w, h := length(n.attr["width"], float64(im.w)), length(n.attr["height"], float64(im.h))
	if w <= 0 || h <= 0 {
		return
	}
	if strings.TrimSpace(n.attr["preserveAspectRatio"]) != "none" {
		s := math.Min(w/float64(im.w), h/float64(im.h))
		nw, nh := float64(im.w)*s, float64(im.h)*s
		x, y, w, h = x+(w-nw)/2, y+(h-nh)/2, nw, nh
	}
	c.printf("q\n")
	c.cm(m)
	c.extGState(st.opacity, 1)
	c.cm(mat{w, 0, 0, -h, x, y + h})
	c.printf("/%s Do\nQ\n", im.name)
}

func rasterize(img image.Image) *pdfImage {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	im := &pdfImage{w: w, h: h, rgb: make([]byte, 0, w*h*3)}
	alpha := make([]byte, 0, w*h)
	opaque := true
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, bl, a := img.At(x, y).RGBA()
			if a < 0xffff {
				opaque = false
			}
			// un-premultiply
			if a > 0 && a < 0xffff {
				r, g, bl = r*0xffff/a, g*0xffff/a, bl*0xffff/a
			}
			im.rgb = append(im.rgb, byte(r>>8), byte(g>>8), byte(bl>>8))
			alpha = append(alpha, byte(a>>8))
		}
	}
	if !opaque {
		im.alpha = alpha
	}
	return im
}

// ------------------------------------------------------------------ document

func deflate(b []byte) []byte {
	var out bytes.Buffer
	z, _ := zlib.NewWriterLevel(&out, zlib.BestCompression)
	_, _ = z.Write(b)
	_ = z.Close()
	return out.Bytes()
}

func (c *canvas) document(wpt, hpt float64) ([]byte, error) {
	var objs [][]byte // object i+1
	add := func(s []byte) int { objs = append(objs, s); return len(objs) }
	stream := func(dict string, data []byte) []byte {
		return []byte(fmt.Sprintf("<< %s /Length %d >>\nstream\n%s\nendstream", dict, len(data), data))
	}
	catalog := add(nil)
	pages := add(nil)
	page := add(nil)
	content := add(stream("/Filter /FlateDecode", deflate(c.out.Bytes())))
	f1 := add([]byte("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"))
	f2 := add([]byte("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"))
	fd := add([]byte("<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>"))
	f3 := add([]byte(fmt.Sprintf("<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor %d 0 R /DW 1000 >>] >>", fd)))

	var xobj strings.Builder
	for _, im := range c.imgList {
		smask := ""
		if im.alpha != nil {
			sm := add(stream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode", im.w, im.h), deflate(im.alpha)))
			smask = fmt.Sprintf(" /SMask %d 0 R", sm)
		}
		im.objRGB = add(stream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter /FlateDecode%s", im.w, im.h, smask), deflate(im.rgb)))
		fmt.Fprintf(&xobj, " /%s %d 0 R", im.name, im.objRGB)
	}
	var gs strings.Builder
	keys := make([]string, 0, len(c.gs))
	for k := range c.gs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		parts := strings.SplitN(k, "/", 2)
		fmt.Fprintf(&gs, " /%s << /Type /ExtGState /ca %s /CA %s >>", c.gs[k], parts[0], parts[1])
	}
	res := fmt.Sprintf("/Font << /F1 %d 0 R /F2 %d 0 R /F3 %d 0 R >>", f1, f2, f3)
	if xobj.Len() > 0 {
		res += " /XObject <<" + xobj.String() + " >>"
	}
	if gs.Len() > 0 {
		res += " /ExtGState <<" + gs.String() + " >>"
	}
	objs[catalog-1] = []byte(fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pages))
	objs[pages-1] = []byte(fmt.Sprintf("<< /Type /Pages /Kids [%d 0 R] /Count 1 >>", page))
	objs[page-1] = []byte(fmt.Sprintf("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %s %s] /Resources << %s >> /Contents %d 0 R >>", pages, ff(wpt), ff(hpt), res, content))
	info := add([]byte("<< /Producer (SpatialMetabo) /Creator (SpatialMetabo) >>"))

	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	offsets := make([]int, len(objs))
	for i, o := range objs {
		offsets[i] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", len(objs)+1)
	for _, off := range offsets {
		fmt.Fprintf(&out, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objs)+1, catalog, info, xref)
	return out.Bytes(), nil
}
