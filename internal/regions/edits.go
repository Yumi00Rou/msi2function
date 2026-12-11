package regions

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/project"
)

// File names inside <project>/regions/.
const (
	Dir          = "regions"
	LabelsRaw    = "regions/labels_raw.tsv"
	LabelsFinal  = "regions/labels.tsv"
	RegionsTable = "regions/regions.tsv"
	SegFile      = "regions/segmentation.json"
	CoordsCache  = "regions/coords.json"
)

// ApplyEdits applies edits in order to the raw regions. It returns the final
// regions (merged regions take the place, label id and colour of their first
// member) and the final name of every raw region name.
func ApplyEdits(raw []project.Region, edits []project.RegionEdit) ([]project.Region, map[string]string, error) {
	cur := append([]project.Region(nil), project.WithDefaults(raw)...)
	mapping := make(map[string]string, len(raw))
	for _, r := range raw {
		mapping[r.Name] = r.Name
	}
	find := func(name string) int {
		for i, r := range cur {
			if r.Name == name {
				return i
			}
		}
		return -1
	}
	for n, e := range edits {
		to := strings.TrimSpace(e.To)
		if to == "" {
			return nil, nil, apperr.Msg("区域名不能为空。")
		}
		if isUnassigned(to) {
			return nil, nil, apperr.Msg(fmt.Sprintf("%q 是保留名（未分配的像素），请换一个名字。", Unassigned))
		}
		if strings.ContainsAny(to, "\t\r\n") {
			return nil, nil, apperr.Msg("区域名不能包含制表符或换行。")
		}
		inFrom := map[string]bool{}
		for _, f := range e.From {
			if find(f) < 0 {
				return nil, nil, apperr.Msg(fmt.Sprintf("第 %d 个编辑：没有名为 %q 的区域。", n+1, f))
			}
			if inFrom[f] {
				return nil, nil, apperr.Msg(fmt.Sprintf("第 %d 个编辑：区域 %q 出现了两次。", n+1, f))
			}
			inFrom[f] = true
		}
		if j := find(to); j >= 0 && !inFrom[to] {
			return nil, nil, apperr.Msg(fmt.Sprintf("已有名为 %q 的区域；要把两个区域合成一个，请用“合并”。", to))
		}
		switch e.Op {
		case "rename":
			if len(e.From) != 1 {
				return nil, nil, apperr.Msg("重命名只针对一个区域。")
			}
			cur[find(e.From[0])].Name = to
		case "merge":
			if len(e.From) < 2 {
				return nil, nil, apperr.Msg("合并至少需要两个区域。")
			}
			keep := find(e.From[0])
			merged := cur[keep]
			merged.Name, merged.Pixels = to, 0
			for _, r := range cur {
				if inFrom[r.Name] {
					merged.Pixels += r.Pixels
				}
			}
			next := make([]project.Region, 0, len(cur))
			for i, r := range cur {
				switch {
				case i == keep:
					next = append(next, merged)
				case !inFrom[r.Name]:
					next = append(next, r)
				}
			}
			cur = next
		default:
			return nil, nil, apperr.Msg(fmt.Sprintf("未知的区域编辑 %s。", e.Op))
		}
		for k, v := range mapping {
			if inFrom[v] {
				mapping[k] = to
			}
		}
	}
	return cur, mapping, nil
}

// ReconcileS2 carries the step-02 comparison over a change of region names:
// before maps raw names to the old final names, after to the new ones. An old
// name is renamed when all its pixels now carry one single new name; names
// that no longer exist are dropped (reference / comparison become "").
func ReconcileS2(s2 *project.S2Params, before, after map[string]string, final []project.Region) *project.S2Params {
	if s2 == nil {
		return nil
	}
	exists := map[string]bool{}
	for _, r := range final {
		exists[r.Name] = true
	}
	targets := map[string]map[string]bool{}
	for raw, old := range before {
		if targets[old] == nil {
			targets[old] = map[string]bool{}
		}
		targets[old][after[raw]] = true
	}
	conv := func(old string) string {
		if old == "" {
			return ""
		}
		if t := targets[old]; len(t) == 1 {
			for n := range t {
				return n
			}
		}
		if exists[old] {
			return old
		}
		return ""
	}
	out := *s2
	out.Reference, out.Comparison = conv(s2.Reference), conv(s2.Comparison)
	if out.Reference == out.Comparison {
		out.Comparison = ""
	}
	ex := []string{}
	seen := map[string]bool{}
	for _, e := range s2.Exclude {
		n := conv(e)
		if n == "" || n == out.Reference || n == out.Comparison || seen[n] {
			continue
		}
		seen[n] = true
		ex = append(ex, n)
	}
	out.Exclude = ex
	return &out
}

// WriteLabels writes x, y, region for every data pixel ("" = unassigned).
func WriteLabels(path string, c *Coords, labels []string) error {
	var b bytes.Buffer
	b.Grow(len(labels) * 20)
	b.WriteString("x\ty\tregion\n")
	for i, l := range labels {
		if l == "" {
			l = Unassigned
		}
		b.WriteString(strconv.Itoa(c.X[i]))
		b.WriteByte('\t')
		b.WriteString(strconv.Itoa(c.Y[i]))
		b.WriteByte('\t')
		b.WriteString(l)
		b.WriteByte('\n')
	}
	return writeFile(path, b.Bytes())
}

// RemapLabels rewrites a labels TSV (x, y, region) with region names mapped
// through mapping (names not in mapping, e.g. "unassigned", stay).
func RemapLabels(src, dst string, mapping map[string]string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	var b bytes.Buffer
	col := -1
	for line := 0; sc.Scan(); line++ {
		text := strings.TrimRight(sc.Text(), "\r")
		fields := strings.Split(text, "\t")
		if line == 0 {
			for i, h := range fields {
				if strings.EqualFold(strings.Trim(strings.TrimSpace(strings.TrimPrefix(h, bom)), `"`), "region") {
					col = i
				}
			}
			if col < 0 {
				return fmt.Errorf("%s: no region column", src)
			}
		} else if col < len(fields) {
			name := strings.Trim(strings.TrimSpace(fields[col]), `"`)
			if to, ok := mapping[name]; ok {
				fields[col] = to
			}
		}
		b.WriteString(strings.Join(fields, "\t"))
		b.WriteByte('\n')
	}
	if err := sc.Err(); err != nil {
		return err
	}
	return writeFile(dst, b.Bytes())
}

// WriteRegionTable writes label_id, name, color, pixel_count.
func WriteRegionTable(path string, rs []project.Region) error {
	var b bytes.Buffer
	b.WriteString("label_id\tname\tcolor\tpixel_count\n")
	for _, r := range project.WithDefaults(rs) {
		fmt.Fprintf(&b, "%d\t%s\t%s\t%d\n", r.LabelID, r.Name, r.Color, r.Pixels)
	}
	return writeFile(path, b.Bytes())
}

func writeFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return fsutil.WriteFileAtomic(path, data)
}
