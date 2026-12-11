// Package exporter writes a project's results to a folder or a zip (spec §5):
// figures (PNG / SVG / PDF), tables (CSV / XLSX), R code, parameters
// (params.yaml), logs, a reproducibility bundle and an HTML summary report.
//
// Figures drawn in the browser arrive as SVG (plus a PNG the browser
// rasterised at the chosen dpi); figures R wrote as PNG are read from the run
// folder. PDF is made here from the SVG (svgpdf.go), XLSX by a small writer
// (xlsx.go), YAML by a small emitter (yaml.go): no third-party dependencies.
package exporter

import (
	"strconv"
	"strings"
	"unicode"
)

// StepSlugs are the per-step sub-folder names (spec §5.3).
var StepSlugs = map[string]string{
	"s1": "01_import", "s2": "02_regions", "s3": "03_differences",
	"s4": "04_pseudo_ms2", "s5": "05_candidates", "s6": "06_modules",
}

// StepFolder is the sub-folder of a step, e.g. "03_differences".
func StepFolder(stepID string) string {
	if s, ok := StepSlugs[stepID]; ok {
		return s
	}
	return SafeName(stepID, "step")
}

// StepNN is the two-digit step number ("s3" -> "03").
func StepNN(stepID string) string {
	n := strings.TrimPrefix(stepID, "s")
	if len(n) == 1 {
		n = "0" + n
	}
	return n
}

// SafeName turns any text (a project name) into a file-name part: letters
// and digits of any script, "-" and "_" are kept; every other run of
// characters becomes one "_". At most 60 characters; fallback when empty.
func SafeName(s, fallback string) string {
	var b strings.Builder
	under := false
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' {
			if r == '_' {
				if under {
					continue
				}
				under = true
			} else {
				under = false
			}
			b.WriteRune(r)
			continue
		}
		if !under {
			b.WriteByte('_')
			under = true
		}
	}
	out := strings.Trim(b.String(), "_-")
	if r := []rune(out); len(r) > 60 {
		out = strings.TrimRight(string(r[:60]), "_-")
	}
	if out == "" {
		return fallback
	}
	return out
}

// Slug makes an ASCII snake_case content name: "volcanoPlot" ->
// "volcano_plot", "de_features.tsv" -> "de_features", "Top FC!" -> "top_fc".
func Slug(s, fallback string) string {
	if i := strings.LastIndexByte(s, '.'); i > 0 && len(s)-i <= 5 {
		s = s[:i]
	}
	var b strings.Builder
	prevLower := false
	under := true // no leading "_"
	for _, r := range s {
		switch {
		case r < 128 && (unicode.IsLetter(r) || unicode.IsDigit(r)):
			if unicode.IsUpper(r) && prevLower && !under {
				b.WriteByte('_')
			}
			b.WriteRune(unicode.ToLower(r))
			prevLower = unicode.IsLower(r) || unicode.IsDigit(r)
			under = false
		default:
			if !under {
				b.WriteByte('_')
				under = true
			}
			prevLower = false
		}
	}
	out := strings.Trim(b.String(), "_")
	if len(out) > 48 {
		out = strings.TrimRight(out[:48], "_")
	}
	if out == "" {
		return fallback
	}
	return out
}

// FileName is <project>_step<NN>_<content>.<ext>, e.g.
// kidney_neg_step03_volcano.pdf. An empty stepID leaves out the step part
// (project-level files such as kidney_neg_report.html).
func FileName(project, stepID, content, ext string) string {
	p := SafeName(project, "project")
	c := Slug(content, "file")
	ext = strings.TrimPrefix(ext, ".")
	if stepID == "" {
		return p + "_" + c + "." + ext
	}
	return p + "_step" + StepNN(stepID) + "_" + c + "." + ext
}

// SheetName makes a valid, unique Excel sheet name (≤ 31 characters, none of
// []:*?/\) and records it in used.
func SheetName(s string, used map[string]bool) string {
	s = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`[]:*?/\`, r) {
			return '_'
		}
		return r
	}, s)
	s = strings.Trim(s, "'")
	if s == "" {
		s = "Sheet"
	}
	trim := func(x string, n int) string {
		r := []rune(x)
		if len(r) > n {
			return string(r[:n])
		}
		return x
	}
	base := trim(s, 31)
	name := base
	for i := 2; used[strings.ToLower(name)]; i++ {
		suf := "_" + strconv.Itoa(i)
		name = trim(base, 31-len(suf)) + suf
	}
	used[strings.ToLower(name)] = true
	return name
}
