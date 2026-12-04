package importer

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/project"
)

// BOM is the UTF-8 byte order mark some editors put at the start of a file.
var BOM = string(rune(0xFEFF))

// LabelsResult is the outcome of ValidateLabels.
type LabelsResult struct {
	Rows    int              `json:"rows"`
	Regions []project.Region `json:"regions"` // in order of first appearance
}

// ValidateLabels checks a region-label TSV: a header with columns x, y and
// region (any order, extra columns allowed, case-insensitive), integer
// coordinates, a non-empty region on every row, no duplicate (x, y). When
// expectedPixels > 0 the row count must match the data (s1 summary.json).
//
// TODO: "坐标顺序与数据一致" needs the pixel coordinates of the data; once
// s1 writes them (e.g. outputs/coords.tsv) compare row by row here.
func ValidateLabels(path string, expectedPixels int) (*LabelsResult, error) {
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
	header := strings.Split(strings.TrimRight(strings.TrimPrefix(sc.Text(), BOM), "\r"), "\t")
	col := map[string]int{"x": -1, "y": -1, "region": -1}
	for i, h := range header {
		k := strings.ToLower(strings.TrimSpace(strings.Trim(h, `"`)))
		if _, ok := col[k]; ok && col[k] < 0 {
			col[k] = i
		}
	}
	var missing []string
	for _, k := range []string{"x", "y", "region"} {
		if col[k] < 0 {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		return nil, apperr.New(
			fmt.Sprintf("标注文件缺少列：%s。第一行应是制表符分隔的列名 x、y、region。", strings.Join(missing, "、")),
			fmt.Errorf("header: %q", header))
	}
	need := max(col["x"], col["y"], col["region"]) + 1

	counts := map[string]int{}
	var order []string
	seen := map[[2]int64]int{}
	rows := 0
	line := 1
	for sc.Scan() {
		line++
		text := strings.TrimRight(sc.Text(), "\r")
		if strings.TrimSpace(text) == "" {
			continue
		}
		fields := strings.Split(text, "\t")
		if len(fields) < need {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行的列数不够（需要 x、y、region 三列，用制表符分隔）。", line))
		}
		x, errX := parseCoord(fields[col["x"]])
		y, errY := parseCoord(fields[col["y"]])
		if errX != nil || errY != nil {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行的坐标不是整数。", line))
		}
		region := strings.TrimSpace(strings.Trim(fields[col["region"]], `"`))
		if region == "" {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行没有区域名。", line))
		}
		key := [2]int64{x, y}
		if first, dup := seen[key]; dup {
			return nil, apperr.Msg(fmt.Sprintf("标注文件第 %d 行与第 %d 行的坐标重复（x=%d, y=%d）。", line, first, x, y))
		}
		seen[key] = line
		if _, ok := counts[region]; !ok {
			order = append(order, region)
		}
		counts[region]++
		rows++
	}
	if err := sc.Err(); err != nil {
		return nil, apperr.New("读取标注文件出错。", err)
	}
	if rows == 0 {
		return nil, apperr.Msg("标注文件只有表头，没有像素。")
	}
	if expectedPixels > 0 && rows != expectedPixels {
		return nil, apperr.Msg(fmt.Sprintf("标注文件有 %d 行，但数据有 %d 个像素，两者必须一一对应。", rows, expectedPixels))
	}
	res := &LabelsResult{Rows: rows}
	for _, r := range order {
		res.Regions = append(res.Regions, project.Region{Name: r, Pixels: counts[r]})
	}
	return res, nil
}

func parseCoord(s string) (int64, error) {
	s = strings.TrimSpace(strings.Trim(s, `"`))
	if v, err := strconv.ParseInt(s, 10, 64); err == nil {
		return v, nil
	}
	// Accept "12.0" as written by some R/pandas exports.
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f != float64(int64(f)) {
		return 0, fmt.Errorf("not an integer: %q", s)
	}
	return int64(f), nil
}
