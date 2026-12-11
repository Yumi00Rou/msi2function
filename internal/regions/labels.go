package regions

import (
	"bufio"
	"errors"
	"fmt"
	"image"
	"image/color"
	_ "image/png" // label images
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	_ "golang.org/x/image/tiff" // label images

	"msi2function/internal/apperr"
	"msi2function/internal/project"
)

// Assignment is one label per data pixel (data order); "" = unassigned.
type Assignment struct {
	Labels []string
	// Order lists the label names in table order (label_id 1, 2, …).
	Order []string
	// Colors holds colours that come with the labels (palette / RGB images).
	Colors map[string]string
}

// Regions summarises a: one Region per label in Order (label_id = position)
// and the number of unassigned pixels.
func (a *Assignment) Regions() ([]project.Region, int) {
	counts := map[string]int{}
	unassigned := 0
	for _, l := range a.Labels {
		if l == "" {
			unassigned++
		} else {
			counts[l]++
		}
	}
	var out []project.Region
	for _, n := range a.Order {
		if counts[n] == 0 {
			continue // a label value that no data pixel carries
		}
		out = append(out, project.Region{Name: n, Pixels: counts[n], Color: a.Colors[n]})
	}
	for i := range out {
		out[i].LabelID = i + 1
		if out[i].Color == "" {
			out[i].Color = project.Palette[i%len(project.Palette)]
		}
	}
	return out, unassigned
}

// IsImage reports whether path is a label image (PNG or TIFF) by extension.
func IsImage(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".png", ".tif", ".tiff":
		return true
	}
	return false
}

// ReadLabels reads a label table or label image against the data coordinates.
func ReadLabels(path string, c *Coords) (*Assignment, error) {
	if IsImage(path) {
		return ReadLabelImage(path, c)
	}
	return ReadLabelTable(path, c)
}

func isUnassigned(s string) bool {
	return strings.EqualFold(s, Unassigned) || s == "NA"
}

// ReadLabelTable reads a CSV / TSV with columns x, y and label (or region),
// separated by tabs, commas or semicolons, in any order and with any extra
// columns. Every coordinate must be a data pixel; data pixels without a row
// stay unassigned.
func ReadLabelTable(path string, c *Coords) (*Assignment, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, apperr.New("标注文件打不开。", err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	if !sc.Scan() {
		return nil, apperr.Msg("标注文件是空的。")
	}
	headLine := strings.TrimRight(strings.TrimPrefix(sc.Text(), bom), "\r")
	sep := string(detectSep([]byte(headLine)))
	header := strings.Split(headLine, sep)
	col := map[string]int{"x": -1, "y": -1, "label": -1, "region": -1}
	for i, h := range header {
		k := strings.ToLower(strings.TrimSpace(strings.Trim(strings.TrimSpace(h), `"`)))
		if v, ok := col[k]; ok && v < 0 {
			col[k] = i
		}
	}
	lc := col["label"]
	if lc < 0 {
		lc = col["region"]
	}
	var missing []string
	if col["x"] < 0 {
		missing = append(missing, "x")
	}
	if col["y"] < 0 {
		missing = append(missing, "y")
	}
	if lc < 0 {
		missing = append(missing, "label")
	}
	if len(missing) > 0 {
		return nil, apperr.New(
			fmt.Sprintf("标签表缺少列：%s。第一行应是列名 x、y、label（或 region），用制表符、逗号或分号分隔。", strings.Join(missing, "、")),
			fmt.Errorf("header: %q", header))
	}
	need := max(col["x"], col["y"], lc) + 1
	idx := c.Index()
	a := &Assignment{Labels: make([]string, len(c.X))}
	seen := map[string]bool{}
	firstLine := make(map[int]int, len(c.X))
	outside, rows := 0, 0
	var ex [2]int64
	line := 1
	for sc.Scan() {
		line++
		text := strings.TrimRight(sc.Text(), "\r")
		if strings.TrimSpace(text) == "" {
			continue
		}
		fields := strings.Split(text, sep)
		if len(fields) < need {
			return nil, apperr.Msg(fmt.Sprintf("标签表第 %d 行的列数不够（需要 x、y、label 三列）。", line))
		}
		x, errX := parseCoord(fields[col["x"]])
		y, errY := parseCoord(fields[col["y"]])
		if errX != nil || errY != nil {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行的坐标不是整数。", line))
		}
		label := strings.TrimSpace(strings.Trim(strings.TrimSpace(fields[lc]), `"`))
		if label == "" {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行没有区域名。", line))
		}
		rows++
		i, ok := idx[[2]int{int(x), int(y)}]
		if !ok {
			if outside == 0 {
				ex = [2]int64{x, y}
			}
			outside++
			continue
		}
		if first, dup := firstLine[i]; dup {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行与第 %d 行的坐标重复（x=%d, y=%d）。", line, first, x, y))
		}
		firstLine[i] = line
		if isUnassigned(label) {
			continue
		}
		a.Labels[i] = label
		if !seen[label] {
			seen[label] = true
			a.Order = append(a.Order, label)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, apperr.New("读取标注文件出错。", err)
	}
	if rows == 0 {
		return nil, apperr.Msg("标注文件只有表头，没有像素。")
	}
	if outside > 0 {
		g := c.Grid()
		return nil, apperr.Msg(fmt.Sprintf("%d 个坐标不在数据中（例如 x=%d, y=%d）；数据的 x 为 %d–%d，y 为 %d–%d。",
			outside, ex[0], ex[1], g.XMin, g.XMin+g.Width-1, g.YMin, g.YMin+g.Height-1))
	}
	if len(a.Order) == 0 {
		return nil, apperr.Msg("标签表里没有区域名（全部是 unassigned）。")
	}
	return a, nil
}

// maxImageLabels guards against continuous images (e.g. an ion image) chosen by mistake.
const maxImageLabels = 1000

// ReadLabelImage reads a PNG or TIFF whose pixel values are labels: grey
// (8 or 16 bit) or palette values, 0 = unassigned, names "label_<value>";
// for colour images every distinct colour is a label (black or transparent =
// unassigned), named label_1, label_2, … in reading order. The image must be
// exactly the data grid (bounding box of the data coordinates); its top-left
// pixel is (xmin, ymin).
func ReadLabelImage(path string, c *Coords) (*Assignment, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, apperr.New("标注文件打不开。", err)
	}
	defer f.Close()
	img, _, err := image.Decode(bufio.NewReader(f))
	if err != nil {
		return nil, apperr.New("标签图读不出来，请使用 PNG 或 TIFF。", err)
	}
	b := img.Bounds()
	if b.Dx() != c.Width || b.Dy() != c.Height {
		return nil, apperr.Msg(fmt.Sprintf("标签图 %d×%d，数据 %d×%d；两者必须一样大（数据坐标的外接矩形）。", b.Dx(), b.Dy(), c.Width, c.Height))
	}
	at := func(i int) (int, int) { return b.Min.X + c.X[i] - c.XMin, b.Min.Y + c.Y[i] - c.YMin }
	a := &Assignment{Labels: make([]string, len(c.X)), Colors: map[string]string{}}

	value := func(x, y int) (int, bool) { return 0, false }
	var pal color.Palette
	switch m := img.(type) {
	case *image.Gray:
		value = func(x, y int) (int, bool) { return int(m.GrayAt(x, y).Y), true }
	case *image.Gray16:
		value = func(x, y int) (int, bool) { return int(m.Gray16At(x, y).Y), true }
	case *image.Paletted:
		pal = m.Palette
		value = func(x, y int) (int, bool) { return int(m.ColorIndexAt(x, y)), true }
	}
	if _, grey := value(b.Min.X, b.Min.Y); grey {
		vals := map[int]bool{}
		for i := range c.X {
			v, _ := value(at(i))
			if v == 0 {
				continue
			}
			vals[v] = true
			if len(vals) > maxImageLabels {
				return nil, apperr.Msg(fmt.Sprintf("标签图里的不同取值超过 %d 个，不像标签图。", maxImageLabels))
			}
			a.Labels[i] = "label_" + strconv.Itoa(v)
		}
		order := make([]int, 0, len(vals))
		for v := range vals {
			order = append(order, v)
		}
		sort.Ints(order)
		for _, v := range order {
			n := "label_" + strconv.Itoa(v)
			a.Order = append(a.Order, n)
			if v < len(pal) {
				a.Colors[n] = hexColor(pal[v])
			}
		}
	} else {
		// Colour image: number the colours in reading order (row by row).
		id := map[[4]uint32]int{}
		var names []string
		for y := b.Min.Y; y < b.Max.Y; y++ {
			for x := b.Min.X; x < b.Max.X; x++ {
				r, g, bl, al := img.At(x, y).RGBA()
				k := [4]uint32{r, g, bl, al}
				if al == 0 || (r == 0 && g == 0 && bl == 0) {
					continue
				}
				if _, ok := id[k]; !ok {
					if len(id) >= maxImageLabels {
						return nil, apperr.Msg(fmt.Sprintf("标签图里的不同取值超过 %d 个，不像标签图。", maxImageLabels))
					}
					id[k] = len(id) + 1
					n := "label_" + strconv.Itoa(len(id))
					names = append(names, n)
					a.Colors[n] = hexColor(img.At(x, y))
				}
			}
		}
		a.Order = names
		for i := range c.X {
			r, g, bl, al := img.At(at(i)).RGBA()
			if n, ok := id[[4]uint32{r, g, bl, al}]; ok {
				a.Labels[i] = names[n-1]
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
		return nil, apperr.Msg("标签图在数据像素上全是 0（未分配）。")
	}
	return a, nil
}

func hexColor(c color.Color) string {
	n := color.NRGBAModel.Convert(c).(color.NRGBA)
	return fmt.Sprintf("#%02X%02X%02X", n.R, n.G, n.B)
}

// FromClasses builds the assignment of a segmentation result: classes is the
// worker's width × height grid of 0-based cluster numbers (nil = no pixel),
// cell = (y - ymin) * width + (x - xmin); labels are cluster_1 … cluster_k.
func FromClasses(c *Coords, width, height, k int, classes []*int) (*Assignment, error) {
	if width != c.Width || height != c.Height || len(classes) != width*height {
		return nil, apperr.Msg(fmt.Sprintf("分割结果的网格 %d×%d 与数据 %d×%d 不一致，请重新运行分割。", width, height, c.Width, c.Height))
	}
	a := &Assignment{Labels: make([]string, len(c.X)), Colors: map[string]string{}}
	for i := 0; i < k; i++ {
		n := fmt.Sprintf("cluster_%d", i+1)
		a.Order = append(a.Order, n)
		a.Colors[n] = project.Palette[i%len(project.Palette)]
	}
	for i := range c.X {
		v := classes[c.Cell(i)]
		if v == nil {
			continue
		}
		if *v < 0 || *v >= k {
			return nil, apperr.New("分割结果格式不对。", errors.New("class out of range"))
		}
		a.Labels[i] = a.Order[*v]
	}
	return a, nil
}

// bom is the UTF-8 byte order mark some editors put at the start of a file.
var bom = string(rune(0xFEFF))
