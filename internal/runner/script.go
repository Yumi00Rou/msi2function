package runner

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"path/filepath"
	"strconv"
	"strings"
)

// Step scripts (Workflow → R Code tab). The app runs every step as
//
//	Rscript run_stage.R --config runs/<id>/config.json --outdir runs/<id>/outputs
//
// and run_stage.R turns config.pipeline into the list given to
// msidataset::run_pipeline() (prepare_pipeline). StepScript writes that same
// list and call as a stand-alone R script; it leaves out only the app's
// progress callback and the export of tables/plots for the UI.

// StepTitle is the English step name used in script headers and file names.
var StepTitle = map[string]string{
	"s1": "Import data", "s2": "Regions", "s3": "Region differences",
	"s4": "Pseudo-MS2 and library matching", "s5": "Candidate metabolites", "s6": "Modules and evidence",
}

// StepFileName is step<N>_<name>.R, e.g. step3_region_differences.R.
func StepFileName(stepID string) string {
	n := strings.TrimPrefix(stepID, "s")
	name := strings.ToLower(StepTitle[stepID])
	name = strings.NewReplacer(" and ", "_", "-", "", " ", "_").Replace(name)
	return "step" + n + "_" + name + ".R"
}

func rStr(s string) string { return strconv.Quote(filepath.ToSlash(s)) }

func rStrs(v []string) string {
	if len(v) == 0 {
		return "character(0)"
	}
	q := make([]string, len(v))
	for i, s := range v {
		q[i] = strconv.Quote(s)
	}
	return "c(" + strings.Join(q, ", ") + ")"
}

// pipelineR renders cfg.Pipeline the way prepare_pipeline() completes it.
func pipelineR(cfg *Config) string {
	p := cfg.Pipeline
	var b strings.Builder
	b.WriteString("cache_dir <- " + rStr(cfg.CacheDir) + "\n")
	b.WriteString("work <- file.path(cache_dir, \"work\")\n")
	b.WriteString("for (d in file.path(work, c(\"spectral\", \"mfc\", \"evidence\"))) dir.create(d, recursive = TRUE, showWarnings = FALSE)\n\n")
	mz := "NULL"
	switch v := p.Input.Mz.(type) {
	case string:
		b.WriteString("mz_tab <- data.table::fread(" + rStr(v) + ", data.table = FALSE)\n")
		mz = "as.numeric(if (\"mz\" %in% names(mz_tab)) mz_tab$mz else mz_tab[[ncol(mz_tab)]])"
	case []float64:
		parts := make([]string, len(v))
		for i, x := range v {
			parts[i] = strconv.FormatFloat(x, 'f', -1, 64)
		}
		mz = "c(" + strings.Join(parts, ", ") + ")"
	}
	b.WriteString("pipeline <- list(\n")
	lines := []string{
		fmt.Sprintf("  input = list(path = %s, format = %s, mz = %s)", rStr(p.Input.Path), strconv.Quote(p.Input.Format), mz),
	}
	// Same names and order as config.json after prepare_pipeline(): absent
	// values stay as NULL entries and mfc_output_dir comes last, because
	// run_pipeline() hashes the whole list into its cache key.
	opt := func(name string, v *string) string {
		if v == nil {
			return "  " + name + " = NULL"
		}
		return "  " + name + " = " + rStr(*v)
	}
	lines = append(lines, opt("labels", p.Labels))
	if p.DE != nil {
		lines = append(lines, fmt.Sprintf("  de = list(regions = %s, exclude = %s)", rStrs(p.DE.Regions), rStrs(p.DE.Exclude)))
	} else {
		lines = append(lines, "  de = NULL")
	}
	lines = append(lines,
		"  ion_mode = "+strconv.Quote(p.IonMode),
		fmt.Sprintf("  spectral = list(workers = %dL, output_dir = file.path(work, \"spectral\"))", p.Spectral.Workers),
		opt("vector_library", p.VectorLibrary),
	)
	if p.Evidence != nil {
		lines = append(lines, fmt.Sprintf("  evidence = list(hmdb_pathways = %s, reactome_mapping = %s, output_dir = file.path(work, \"evidence\"))",
			rStr(p.Evidence.HMDBPathways), rStr(p.Evidence.ReactomeMapping)))
	} else {
		lines = append(lines, "  evidence = NULL")
	}
	lines = append(lines, opt("resources", p.Resources))
	if len(p.Params) > 0 {
		lines = append(lines, "  params = "+rValue(p.Params, "  "))
	}
	lines = append(lines, "  mfc_output_dir = file.path(work, \"mfc\")")
	b.WriteString(strings.Join(lines, ",\n"))
	b.WriteString("\n)\n")
	return b.String()
}

// paramOrder is the order params entries are written in (others follow sorted).
var paramOrder = []string{"de", "pseudo_ms2", "spectral", "adducts", "mfc", "modules",
	"log2fc", "fdr", "p_adjust", "tile_pixels", "region_min_pixels", "min_rho", "min_mz_gap",
	"precursor_ppm", "fragment_ppm", "min_matched_peaks", "ms1_ppm", "min_priority_score", "weights",
	"pseudo", "ms1", "spatial", "cluster", "k_min", "k_max", "k", "min_module_size"}

// rValue renders a config value as R the way jsonlite reads config.json:
// objects become list(), string arrays c(), whole numbers integers (5L).
func rValue(v any, indent string) string {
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
	case int:
		return strconv.Itoa(x) + "L"
	case float64:
		if x == math.Trunc(x) && math.Abs(x) < 1e15 {
			return strconv.FormatFloat(x, 'f', -1, 64) + "L"
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	case []string:
		return rStrs(x)
	case []any:
		parts := make([]string, len(x))
		for i, e := range x {
			parts[i] = rValue(e, indent)
		}
		return "c(" + strings.Join(parts, ", ") + ")"
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		rank := func(k string) int {
			for i, o := range paramOrder {
				if o == k {
					return i
				}
			}
			return len(paramOrder)
		}
		sort.Slice(keys, func(i, j int) bool {
			if ri, rj := rank(keys[i]), rank(keys[j]); ri != rj {
				return ri < rj
			}
			return keys[i] < keys[j]
		})
		nested := false
		for _, k := range keys {
			if _, ok := x[k].(map[string]any); ok {
				nested = true
			}
		}
		parts := make([]string, len(keys))
		for i, k := range keys {
			parts[i] = k + " = " + rValue(x[k], indent+"  ")
		}
		if !nested {
			return "list(" + strings.Join(parts, ", ") + ")"
		}
		return "list(\n" + indent + "  " + strings.Join(parts, ",\n"+indent+"  ") + "\n" + indent + ")"
	}
	b, _ := json.Marshal(v)
	return string(b)
}

func header(title, source string, cfg *Config) string {
	return fmt.Sprintf(`# SpatialMetabo · %s
# %s
# Tool: %s · Reference: %s
# Same pipeline list and run_pipeline() call as the app (tools/msidataset/run_stage.R),
# without the app's progress reporting and result export.

library(msidataset)

`, title, source, orDash(cfg.Versions.Tool), orDash(cfg.Versions.Reference))
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

// StepScript is the R code of one step. source describes where the
// parameters come from (a finished run, or the current settings).
func StepScript(cfg *Config, source string) string {
	return StepScriptWith(cfg, source, "")
}

// StepScriptWith is StepScript with extra R code (e.g. how step 02 made the
// labels file) between the header and the pipeline list.
func StepScriptWith(cfg *Config, source, pre string) string {
	n := strings.TrimPrefix(cfg.Step, "s")
	var b strings.Builder
	b.WriteString(header("Step "+n+" · "+StepTitle[cfg.Step], source, cfg))
	if pre != "" {
		b.WriteString(strings.TrimRight(pre, "\n"))
		b.WriteString("\n\n# ---- Pipeline ----\n")
	}
	b.WriteString(pipelineR(cfg))
	b.WriteString(fmt.Sprintf("\nres <- msidataset::run_pipeline(pipeline, to = %s, cache_dir = cache_dir)\n", strconv.Quote(cfg.To)))
	return b.String()
}

// PipelineScript runs steps in order with one shared cache, as the app does:
// each call reuses the checkpoints of the steps before it.
func PipelineScript(cfgs []*Config, source string) string {
	if len(cfgs) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString(header("Full pipeline", source, cfgs[len(cfgs)-1]))
	b.WriteString(pipelineR(cfgs[len(cfgs)-1]))
	for _, c := range cfgs {
		n := strings.TrimPrefix(c.Step, "s")
		b.WriteString(fmt.Sprintf("\n# Step %s · %s\nres <- msidataset::run_pipeline(pipeline, to = %s, cache_dir = cache_dir)\n", n, StepTitle[c.Step], strconv.Quote(c.To)))
	}
	return b.String()
}
