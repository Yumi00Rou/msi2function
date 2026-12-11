package runner

import (
	"fmt"
	"path/filepath"
	"slices"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/project"
)

// Config is runs/<runId>/config.json (CONTRACT.md §5, v0.1 revision).
type Config struct {
	Step     string   `json:"step"`
	To       string   `json:"to"`
	CacheDir string   `json:"cache_dir"`
	Pipeline Pipeline `json:"pipeline"`
	Versions Versions `json:"versions"`
}

// Pipeline is passed to run_pipeline(). Work directories for matching, MFC
// and evidence are deliberately absent: they default to <cache_dir>/work/…
// and are part of the cache key, so Go must not set them per run.
type Pipeline struct {
	Input         Input     `json:"input"`
	Labels        *string   `json:"labels"`
	DE            *DE       `json:"de"`
	IonMode       string    `json:"ion_mode"`
	Spectral      Spectral  `json:"spectral"`
	VectorLibrary *string   `json:"vector_library"`
	Evidence      *Evidence `json:"evidence"`
	Resources     *string   `json:"resources"`
	// Params is msidataset >= 0.2.1.9002 config$params (steps 03-06).
	Params map[string]any `json:"params,omitempty"`
}

// Input is handed to read_msi_data() as-is. Mz is null for imzML; for CSV
// it is required: a number array or the absolute path of an m/z list file.
type Input struct {
	Path   string `json:"path"`
	Format string `json:"format"`
	Mz     any    `json:"mz"`
}

// DE: Regions = [reference, comparison] (log2FC = comparison / reference).
// Exclude is always sent, [] when empty — omitting it makes the package
// exclude "VESSEL" by default.
type DE struct {
	Regions []string `json:"regions"`
	Exclude []string `json:"exclude"`
}

type Spectral struct {
	Workers int `json:"workers"`
}

type Evidence struct {
	HMDBPathways    string `json:"hmdb_pathways"`
	ReactomeMapping string `json:"reactome_mapping"`
}

type Versions struct {
	Tool      string `json:"tool"`
	Reference string `json:"reference"`
}

// Files inside the reference pack (scripts/pack_msidataset_reference.py
// --extra destinations in guide §7.5). TODO: confirm once the pack is built.
const (
	RefVectorLibrary   = "vector_library"
	RefHMDBPathways    = "pathways/hmdb_pathways.tsv"
	RefReactomeMapping = "pathways/hmdb_reactome.tsv"
	RefPositiveYAML    = "positive/resources.yaml"
)

// ConfigInput is everything BuildConfig needs besides the project.
type ConfigInput struct {
	Layout      paths.Layout
	RefRoot     string // "" when the reference pack is not installed
	ToolVersion string
	RefVersion  string
	GOOS        string
}

// BuildConfig produces config.json for stepID. The pipeline block is the
// same for every step of a project (only step/to differ) so that
// run_pipeline()'s config hash — and therefore its checkpoints — stay valid
// between steps (guide §8.3).
func BuildConfig(p *project.Project, stepID string, in ConfigInput) (*Config, error) {
	def, ok := project.Def(stepID)
	if !ok {
		return nil, apperr.Msg(fmt.Sprintf("未知步骤 %s。", stepID))
	}
	if p.Data == nil || len(p.Data.Files) == 0 {
		return nil, apperr.Msg("请先在第 01 步添加数据。")
	}
	projDir := in.Layout.Project(p.ID)
	abs := func(rel string) string { return filepath.Join(projDir, filepath.FromSlash(rel)) }

	cfg := &Config{
		Step:     stepID,
		To:       def.To,
		CacheDir: in.Layout.Cache(p.ID),
		Versions: Versions{Tool: in.ToolVersion, Reference: in.RefVersion},
	}
	pl := &cfg.Pipeline
	pl.Input = Input{Path: abs(p.Data.Files[0]), Format: p.Data.Format}
	if p.Data.Format == "csv" {
		switch {
		case len(p.Data.Mz) > 0:
			pl.Input.Mz = p.Data.Mz
		case p.Data.MzFile != "":
			pl.Input.Mz = abs(p.Data.MzFile)
		default:
			return nil, apperr.Msg("像素表 CSV 需要同时提供 m/z 列表，请在第 01 步补上。")
		}
	}
	if p.Labels != nil && p.Labels.File != "" {
		s := abs(p.Labels.File)
		pl.Labels = &s
	}
	if s2 := p.Params.S2; s2 != nil && s2.Reference != "" && s2.Comparison != "" {
		ex := append([]string{}, s2.Exclude...) // never nil: always serialised as []
		// Data pixels without a label are "unassigned" in the labels file
		// (step 02 v2); like every other region outside the comparison, leave them out.
		if p.Labels != nil && p.Labels.Unassigned > 0 && !slices.Contains(ex, "unassigned") {
			ex = append(ex, "unassigned")
		}
		pl.DE = &DE{Regions: []string{s2.Reference, s2.Comparison}, Exclude: ex}
	}
	pl.IonMode = "negative"
	pl.Spectral.Workers = 4
	if s4 := p.Params.S4; s4 != nil {
		if s4.IonMode != "" {
			pl.IonMode = s4.IonMode
		}
		if s4.Workers > 0 {
			pl.Spectral.Workers = s4.Workers
		}
	}
	if in.GOOS == "windows" {
		pl.Spectral.Workers = 1 // mclapply cannot fork on Windows (guide §13)
	}
	pl.Params = pipelineParams(p)
	if in.RefRoot != "" {
		v := filepath.Join(in.RefRoot, RefVectorLibrary)
		pl.VectorLibrary = &v
		pl.Evidence = &Evidence{
			HMDBPathways:    filepath.Join(in.RefRoot, filepath.FromSlash(RefHMDBPathways)),
			ReactomeMapping: filepath.Join(in.RefRoot, filepath.FromSlash(RefReactomeMapping)),
		}
		if pl.IonMode == "positive" {
			r := filepath.Join(in.RefRoot, filepath.FromSlash(RefPositiveYAML))
			if fsutil.Exists(r) {
				pl.Resources = &r
			}
		}
	} else if def.NeedsRef {
		return nil, apperr.Msg("第 04–06 步需要先在「首选项 → 组件」中安装参考资源。")
	}
	if pl.IonMode == "positive" && def.NeedsRef && pl.Resources == nil {
		return nil, apperr.Msg("参考资源里没有正离子资源，第 04 步只能选负离子。")
	}
	return cfg, nil
}

// pipelineParams maps the stored step 03-06 parameters to msidataset config$params.
// de / pseudo_ms2 / spectral / modules are always sent (explicit defaults give the
// same cache keys as omitted ones); mfc only when changed, because its defaults
// come from the matching_config YAML of the reference pack.
func pipelineParams(p *project.Project) map[string]any {
	s3, s5, s6 := p.EffectiveS3(), p.EffectiveS5(), p.EffectiveS6()
	s4 := project.S4Params{}
	if p.Params.S4 != nil {
		s4 = *p.Params.S4
	}
	or := func(v, d float64) float64 {
		if v == 0 {
			return d
		}
		return v
	}
	peaks := s4.MinMatchedPeaks
	if peaks == 0 {
		peaks = project.DefaultMinPeak
	}
	out := map[string]any{
		"de": map[string]any{"log2fc": s3.Log2FC, "fdr": s3.FDR, "p_adjust": s3.PAdjust,
			"tile_pixels": s3.TilePixels, "region_min_pixels": s3.RegionMinPixels},
		"pseudo_ms2": map[string]any{"min_rho": or(s4.MinRho, project.DefaultMinRho), "min_mz_gap": or(s4.MinMzGap, project.DefaultMzGap)},
		"spectral": map[string]any{"precursor_ppm": or(s4.PrecursorPPM, project.DefaultPrecPPM),
			"fragment_ppm": or(s4.FragmentPPM, project.DefaultFragPPM), "min_matched_peaks": peaks},
	}
	if len(s4.Adducts) > 0 {
		out["adducts"] = s4.Adducts
	}
	if s5 != project.DefaultS5 {
		out["mfc"] = map[string]any{"ms1_ppm": s5.MS1PPM, "min_priority_score": s5.MinPriorityScore,
			"weights": map[string]any{"pseudo": s5.Weights.Pseudo, "ms1": s5.Weights.MS1, "spatial": s5.Weights.Spatial, "cluster": s5.Weights.Cluster}}
	}
	mod := map[string]any{"k_min": s6.KMin, "k_max": s6.KMax, "min_module_size": s6.MinModuleSize}
	if s6.KMode == "fixed" {
		mod["k"] = s6.K
	}
	out["modules"] = mod
	return out
}
