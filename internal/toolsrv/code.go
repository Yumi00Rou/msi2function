package toolsrv

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Functions each command needs, in definition order (blocks of msi_tools.R).
var codeDeps = map[string][]string{
	"ion_image":     {"mt_load", "mt_grid", "mt_ion", "mt_ion_image"},
	"mean_spectrum": {"mt_load", "mt_mean_spectrum"},
	"segment":       {"mt_load", "mt_grid", "mt_segment"},
	"roi_stats":     {"mt_load", "mt_ion", "mt_mean_spectrum", "mt_roi_stats"},
	"diff":          {"mt_load", "mt_diff"},
	"group_values":  {"mt_load", "mt_ion", "mt_group_values"},
}

// Argument order of each call; values come from the request params.
var codeArgs = map[string][]string{
	"ion_image":     {"mz", "tol", "unit", "normalize", "upper"},
	"mean_spectrum": {"cells", "n_peaks"},
	"segment":       {"method", "k", "seed", "r", "s"},
	"roi_stats":     {"mz", "tol", "unit", "normalize"},
	"diff":          {"method", "fc", "padj", "top_n"},
	"group_values":  {"mz", "tol", "unit", "normalize"},
}

var intArgs = map[string]bool{"k": true, "seed": true, "n_peaks": true, "top_n": true}

// Blocks splits msi_tools.R into its "# ---- fn: <name>" ... "# ---- end" blocks.
func Blocks(src string) map[string]string {
	out := map[string]string{}
	var name string
	var b strings.Builder
	for _, line := range strings.Split(strings.ReplaceAll(src, "\r\n", "\n"), "\n") {
		switch {
		case strings.HasPrefix(line, "# ---- fn: "):
			name = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(line, "# ---- fn: "), "----"))
			b.Reset()
		case strings.HasPrefix(line, "# ---- end") && name != "":
			out[name] = strings.TrimRight(b.String(), "\n")
			name = ""
		case name != "":
			b.WriteString(line)
			b.WriteByte('\n')
		}
	}
	return out
}

// rCells renders grid cells compactly: c(10:25, 40, 52:60).
func rCells(v []any) string {
	n := make([]int, 0, len(v))
	for _, x := range v {
		if f, ok := x.(float64); ok {
			n = append(n, int(f))
		}
	}
	if len(n) == 0 {
		return "integer(0)"
	}
	sort.Ints(n)
	var parts []string
	for i := 0; i < len(n); {
		j := i
		for j+1 < len(n) && n[j+1] == n[j]+1 {
			j++
		}
		if j > i {
			parts = append(parts, fmt.Sprintf("%d:%d", n[i], n[j]))
		} else {
			parts = append(parts, strconv.Itoa(n[i]))
		}
		i = j + 1
	}
	var b strings.Builder
	b.WriteString("c(")
	for i, p := range parts {
		if i > 0 {
			b.WriteString(", ")
			if i%12 == 0 {
				b.WriteString("\n    ")
			}
		}
		b.WriteString(p)
	}
	b.WriteString(")")
	return b.String()
}

func rValue(name string, v any) string {
	switch x := v.(type) {
	case nil:
		return "NULL"
	case string:
		return strconv.Quote(x)
	case bool:
		if x {
			return "TRUE"
		}
		return "FALSE"
	case float64:
		if intArgs[name] {
			return strconv.Itoa(int(x)) + "L"
		}
		return strconv.FormatFloat(x, 'f', -1, 64)
	case []any:
		if name == "cells" || name == "cells_a" || name == "cells_b" {
			return rCells(x)
		}
		parts := make([]string, len(x))
		for i, e := range x {
			parts[i] = rValue(name, e)
		}
		return "c(" + strings.Join(parts, ", ") + ")"
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func rGroups(list any) string {
	items, _ := list.([]any)
	var parts []string
	for _, it := range items {
		m, _ := it.(map[string]any)
		parts = append(parts, fmt.Sprintf("  list(name = %s, cells = %s)", rValue("name", m["name"]), rCells(asSlice(m["cells"]))))
	}
	return "list(\n" + strings.Join(parts, ",\n") + "\n)"
}

func asSlice(v any) []any {
	s, _ := v.([]any)
	return s
}

// Code returns the stand-alone R script for one tool run: the functions it uses,
// copied from msi_tools.R, then the load and the call with the run's parameters.
func Code(toolsR, dataset, cmd string, params json.RawMessage) (string, error) {
	return CodeWith(toolsR, dataset, nil, cmd, params)
}

// CodeWith is Code for a dataset loaded with extra parameters (LoadWith):
// mz (an m/z list file or the values) goes to mt_load() for a pixel CSV.
func CodeWith(toolsR, dataset string, extra map[string]any, cmd string, params json.RawMessage) (string, error) {
	deps, ok := codeDeps[cmd]
	if !ok {
		return "", fmt.Errorf("unknown tool %s", cmd)
	}
	src, err := os.ReadFile(toolsR)
	if err != nil {
		return "", err
	}
	blocks := Blocks(string(src))
	var p map[string]any
	if len(params) > 0 {
		if err := json.Unmarshal(params, &p); err != nil {
			return "", err
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# SpatialMetabo Tools · %s\n", cmd)
	b.WriteString("# The functions below are the ones the app runs (tools/msidataset/msi_tools.R),\n")
	b.WriteString("# followed by the call with this run's parameters.\n")
	b.WriteString("# Grid cell = (y - ymin) * width + (x - xmin), 0-based.\n\n")
	b.WriteString("suppressPackageStartupMessages({ library(Cardinal); library(uwot) })\n\n")
	for _, d := range deps {
		blk, ok := blocks[d]
		if !ok {
			return "", fmt.Errorf("msi_tools.R has no block %s", d)
		}
		b.WriteString(blk)
		b.WriteString("\n\n")
	}
	load := strconv.Quote(filepath.ToSlash(dataset))
	switch mz := extra["mz"].(type) {
	case string:
		load += ", mz = " + strconv.Quote(filepath.ToSlash(mz))
	case []float64:
		parts := make([]string, len(mz))
		for i, x := range mz {
			parts[i] = strconv.FormatFloat(x, 'f', -1, 64)
		}
		load += ", mz = c(" + strings.Join(parts, ", ") + ")"
	}
	fmt.Fprintf(&b, "ds <- mt_load(%s)\n", load)
	args := []string{}
	for _, a := range codeArgs[cmd] {
		if v, ok := p[a]; ok {
			args = append(args, a+" = "+rValue(a, v))
		}
	}
	join := func(prefix string) string {
		if len(args) == 0 {
			return prefix + ")"
		}
		return prefix + ", " + strings.Join(args, ", ") + ")"
	}
	switch cmd {
	case "ion_image":
		b.WriteString(join("res <- mt_ion_image(ds") + "\n")
	case "mean_spectrum":
		if _, ok := p["cells"]; !ok {
			args = append([]string{"cells = NULL"}, args...)
		}
		b.WriteString(join("res <- mt_mean_spectrum(ds") + "\n")
	case "segment":
		b.WriteString(join("res <- mt_segment(ds") + "\n")
	case "roi_stats":
		b.WriteString("rois <- " + rGroups(p["rois"]) + "\n")
		b.WriteString(join("res <- mt_roi_stats(ds, rois") + "\n")
	case "diff":
		b.WriteString("cells_a <- " + rCells(asSlice(p["cells_a"])) + "\n")
		b.WriteString("cells_b <- " + rCells(asSlice(p["cells_b"])) + "\n")
		b.WriteString(join("res <- mt_diff(ds, cells_a, cells_b") + "\n")
	case "group_values":
		b.WriteString("groups <- " + rGroups(p["groups"]) + "\n")
		b.WriteString(join("res <- mt_group_values(ds, groups = groups") + "\n")
	}
	return b.String(), nil
}
