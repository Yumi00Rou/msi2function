package runner

import (
	"strings"
	"testing"
)

func TestStepScript(t *testing.T) {
	labels := "/p/data/labels.tsv"
	cfg := &Config{
		Step: "s3", To: "detect_de_features", CacheDir: "/p/cache",
		Pipeline: Pipeline{
			Input:    Input{Path: "/p/data/pixels.csv", Format: "csv", Mz: "/p/data/mz.tsv"},
			Labels:   &labels,
			DE:       &DE{Regions: []string{"cortex", "medulla"}, Exclude: []string{}},
			IonMode:  "negative",
			Spectral: Spectral{Workers: 1},
		},
	}
	code := StepScript(cfg, "Parameters: test.")
	for _, want := range []string{
		`library(msidataset)`,
		`cache_dir <- "/p/cache"`,
		`mz_tab <- data.table::fread("/p/data/mz.tsv"`,
		`de = list(regions = c("cortex", "medulla"), exclude = character(0))`,
		`spectral = list(workers = 1L, output_dir = file.path(work, "spectral"))`,
		`res <- msidataset::run_pipeline(pipeline, to = "detect_de_features", cache_dir = cache_dir)`,
	} {
		if !strings.Contains(code, want) {
			t.Errorf("script lacks %q:\n%s", want, code)
		}
	}
	if got := StepFileName("s4"); got != "step4_pseudoms2_library_matching.R" {
		t.Errorf("StepFileName(s4) = %s", got)
	}
	if got := StepFileName("s3"); got != "step3_region_differences.R" {
		t.Errorf("StepFileName(s3) = %s", got)
	}
	all := PipelineScript([]*Config{{Step: "s1", To: "read_msi_data", CacheDir: "/c"}, cfg}, "x")
	if strings.Count(all, "msidataset::run_pipeline(") != 2 || strings.Count(all, "pipeline <- list(") != 1 {
		t.Errorf("pipeline script:\n%s", all)
	}
}

func TestStepScriptParams(t *testing.T) {
	cfg := &Config{Step: "s6", To: "build_llm_evidence", CacheDir: "/c",
		Pipeline: Pipeline{Input: Input{Path: "/d.imzML", Format: "imzml"}, IonMode: "negative", Spectral: Spectral{Workers: 1},
			Params: map[string]any{
				"de":      map[string]any{"log2fc": 0.5, "fdr": 0.05, "p_adjust": "holm", "tile_pixels": 20, "region_min_pixels": 30},
				"adducts": []string{"[M-H]-"},
				"modules": map[string]any{"k_min": 2, "k_max": 8, "k": 4, "min_module_size": 5},
			}}}
	code := StepScript(cfg, "x")
	for _, want := range []string{
		`params = list(`,
		`de = list(log2fc = 0.5, fdr = 0.05, p_adjust = "holm", tile_pixels = 20L, region_min_pixels = 30L)`,
		`adducts = c("[M-H]-")`,
		`modules = list(k_min = 2L, k_max = 8L, k = 4L, min_module_size = 5L)`,
	} {
		if !strings.Contains(code, want) {
			t.Errorf("script lacks %q:\n%s", want, code)
		}
	}
	if strings.Index(code, "params = list(") > strings.Index(code, "mfc_output_dir") {
		t.Errorf("params must come before mfc_output_dir")
	}
}
