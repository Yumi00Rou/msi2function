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
