package project

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"

	"msi2function/internal/apperr"
)

// Steps 03-06 parameters (msidataset >= 0.2.1.9002 config$params). Zero values
// mean "default"; Normalize fills them in so project.json always holds the
// effective values. Defaults reproduce the 0.2.1.9001 results.

type S3Params struct {
	Log2FC          float64 `json:"log2fc"`          // |log2FC| > log2fc
	FDR             float64 `json:"fdr"`             // adjusted p < fdr
	PAdjust         string  `json:"pAdjust"`         // BH | bonferroni | holm
	TilePixels      int     `json:"tilePixels"`      // spatial tile edge (pseudo-replicates)
	RegionMinPixels int     `json:"regionMinPixels"` // pixels of each region per usable tile
}

// MFCWeights are the candidate priority weights (pseudo-MS2 / MS1 / spatial / cluster support).
type MFCWeights struct {
	Pseudo  float64 `json:"pseudo"`
	MS1     float64 `json:"ms1"`
	Spatial float64 `json:"spatial"`
	Cluster float64 `json:"cluster"`
}

type S5Params struct {
	MS1PPM           float64    `json:"ms1Ppm"`
	MinPriorityScore float64    `json:"minPriorityScore"`
	Weights          MFCWeights `json:"weights"`
}

type S6Params struct {
	KMode         string `json:"kMode"` // auto | fixed
	KMin          int    `json:"kMin"`
	KMax          int    `json:"kMax"`
	K             int    `json:"k"` // used when kMode = fixed
	MinModuleSize int    `json:"minModuleSize"`
}

// Defaults (msidataset 0.2.1.9002; MFC values are those of the shipped matching_config YAML).
var (
	DefaultS3      = S3Params{Log2FC: 0.25, FDR: 0.05, PAdjust: "BH", TilePixels: 20, RegionMinPixels: 30}
	DefaultS5      = S5Params{MS1PPM: 10, MinPriorityScore: 0, Weights: MFCWeights{Pseudo: 0.7, MS1: 0.1, Spatial: 0.2, Cluster: 0.1}}
	DefaultS6      = S6Params{KMode: "auto", KMin: 2, KMax: 8, K: 5, MinModuleSize: 5}
	DefaultMinRho  = 0.8
	DefaultMzGap   = 10.0
	DefaultPrecPPM = 10.0
	DefaultFragPPM = 15.0
	DefaultMinPeak = 2
)

// AdductsFor lists the adducts msidataset uses for an ion mode.
func AdductsFor(ion string) []string {
	if ion == "positive" {
		return []string{"[M+H]+", "[M+Na]+", "[M+K]+"}
	}
	return []string{"[M-H]-", "[M+Cl]-"}
}

func inRange(name string, v, lo, hi float64, loOpen bool) error {
	if math.IsNaN(v) || v > hi || v < lo || (loOpen && v == lo) {
		if loOpen {
			return apperr.Msg(fmt.Sprintf("参数 %s 必须大于 %s 且不超过 %s。", name, num(lo), num(hi)))
		}
		return apperr.Msg(fmt.Sprintf("参数 %s 必须在 %s 到 %s 之间。", name, num(lo), num(hi)))
	}
	return nil
}

func num(f float64) string { return strconv.FormatFloat(f, 'g', -1, 64) }

func (v *S3Params) normalize() error {
	d := DefaultS3
	if v.FDR == 0 {
		v.FDR = d.FDR
	}
	if v.PAdjust == "" {
		v.PAdjust = d.PAdjust
	}
	if v.TilePixels == 0 {
		v.TilePixels = d.TilePixels
	}
	if v.RegionMinPixels == 0 {
		v.RegionMinPixels = d.RegionMinPixels
	}
	if err := inRange("log2fc", v.Log2FC, 0, 20, false); err != nil {
		return err
	}
	if err := inRange("fdr", v.FDR, 0, 1, true); err != nil {
		return err
	}
	if v.PAdjust != "BH" && v.PAdjust != "bonferroni" && v.PAdjust != "holm" {
		return apperr.Msg("p 值校正方法只能是 BH、Bonferroni 或 Holm。")
	}
	if v.TilePixels < 2 || v.TilePixels > 500 {
		return apperr.Msg("分块边长必须在 2–500 像素之间。")
	}
	if v.RegionMinPixels < 1 || v.RegionMinPixels > 100000 {
		return apperr.Msg("每块最少像素数必须在 1–100000 之间。")
	}
	return nil
}

func (v *S4Params) normalize() error {
	if v.IonMode == "" {
		v.IonMode = "negative"
	}
	if v.IonMode != "negative" && v.IonMode != "positive" {
		return apperr.Msg("离子模式只能是负离子或正离子。")
	}
	if v.Workers <= 0 {
		v.Workers = 4
	}
	if v.Workers > 64 {
		return apperr.Msg("并行数不能超过 64。")
	}
	if v.MinRho == 0 {
		v.MinRho = DefaultMinRho
	}
	if v.MinMzGap == 0 {
		v.MinMzGap = DefaultMzGap
	}
	if v.PrecursorPPM == 0 {
		v.PrecursorPPM = DefaultPrecPPM
	}
	if v.FragmentPPM == 0 {
		v.FragmentPPM = DefaultFragPPM
	}
	if v.MinMatchedPeaks == 0 {
		v.MinMatchedPeaks = DefaultMinPeak
	}
	for _, c := range []struct {
		n      string
		v, lo  float64
		hi     float64
		loOpen bool
	}{{"min_rho", v.MinRho, 0, 1, true}, {"min_mz_gap", v.MinMzGap, 0, 500, true},
		{"precursor_ppm", v.PrecursorPPM, 0, 1000, true}, {"fragment_ppm", v.FragmentPPM, 0, 1000, true}} {
		if err := inRange(c.n, c.v, c.lo, c.hi, c.loOpen); err != nil {
			return err
		}
	}
	if v.MinMatchedPeaks < 1 || v.MinMatchedPeaks > 100 {
		return apperr.Msg("最少匹配峰数必须在 1–100 之间。")
	}
	// Adducts: a subset of the ion mode's list; empty or all = all. Switching the
	// ion mode drops adducts of the other mode.
	allowed := map[string]bool{}
	for _, a := range AdductsFor(v.IonMode) {
		allowed[a] = true
	}
	keep := []string{}
	seen := map[string]bool{}
	for _, a := range v.Adducts {
		if allowed[a] && !seen[a] {
			keep = append(keep, a)
			seen[a] = true
		}
	}
	if len(keep) == len(allowed) {
		keep = nil
	}
	v.Adducts = keep
	return nil
}

func (v *S5Params) normalize() error {
	d := DefaultS5
	if v.MS1PPM == 0 {
		v.MS1PPM = d.MS1PPM
	}
	w := v.Weights
	if w == (MFCWeights{}) {
		v.Weights = d.Weights
		w = d.Weights
	}
	if err := inRange("ms1_ppm", v.MS1PPM, 0, 1000, true); err != nil {
		return err
	}
	if err := inRange("min_priority_score", v.MinPriorityScore, 0, 1, false); err != nil {
		return err
	}
	for _, x := range []float64{w.Pseudo, w.MS1, w.Spatial, w.Cluster} {
		if err := inRange("weights", x, 0, 100, false); err != nil {
			return err
		}
	}
	if w.Pseudo+w.Spatial+w.Cluster <= 0 {
		return apperr.Msg("pseudo-MS2、空间和聚类三项权重不能全为 0。")
	}
	return nil
}

func (v *S6Params) normalize() error {
	d := DefaultS6
	if v.KMode == "" {
		v.KMode = d.KMode
	}
	if v.KMin == 0 {
		v.KMin = d.KMin
	}
	if v.KMax == 0 {
		v.KMax = d.KMax
	}
	if v.K == 0 {
		v.K = d.K
	}
	if v.MinModuleSize == 0 {
		v.MinModuleSize = d.MinModuleSize
	}
	if v.KMode != "auto" && v.KMode != "fixed" {
		return apperr.Msg("k 的设置只能是自动或固定。")
	}
	if v.KMin < 2 || v.KMax > 15 || v.KMin > v.KMax {
		return apperr.Msg("k 的搜索范围必须满足 2 ≤ 最小值 ≤ 最大值 ≤ 15。")
	}
	if v.K < 2 || v.K > 15 {
		return apperr.Msg("固定 k 必须在 2–15 之间。")
	}
	if v.MinModuleSize < 1 || v.MinModuleSize > 1000 {
		return apperr.Msg("最小模块大小必须在 1–1000 之间。")
	}
	return nil
}

// applyParams36 handles s3, s5 and s6 (s4 has its own case for the ion mode).
func applyParams36(p *Project, stepID string, raw []byte) (bool, error) {
	switch stepID {
	case "s3":
		var v S3Params
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("第 03 步参数格式不对。", err)
		}
		if err := v.normalize(); err != nil {
			return false, err
		}
		if p.Params.S3 != nil && *p.Params.S3 == v {
			return false, nil
		}
		p.Params.S3 = &v
		MarkStale(p, "s3", false)
	case "s5":
		var v S5Params
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("第 05 步参数格式不对。", err)
		}
		if err := v.normalize(); err != nil {
			return false, err
		}
		if p.Params.S5 != nil && *p.Params.S5 == v {
			return false, nil
		}
		p.Params.S5 = &v
		MarkStale(p, "s5", false)
	case "s6":
		var v S6Params
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("第 06 步参数格式不对。", err)
		}
		if err := v.normalize(); err != nil {
			return false, err
		}
		if p.Params.S6 != nil && *p.Params.S6 == v {
			return false, nil
		}
		p.Params.S6 = &v
		MarkStale(p, "s6", false)
	default:
		return false, apperr.Msg(fmt.Sprintf("未知步骤 %s。", stepID))
	}
	return true, nil
}

// EffectiveS3 / S5 / S6 return the stored parameters or the defaults.
func (p *Project) EffectiveS3() S3Params {
	if p.Params.S3 != nil {
		return *p.Params.S3
	}
	return DefaultS3
}
func (p *Project) EffectiveS5() S5Params {
	if p.Params.S5 != nil {
		return *p.Params.S5
	}
	return DefaultS5
}
func (p *Project) EffectiveS6() S6Params {
	if p.Params.S6 != nil {
		return *p.Params.S6
	}
	return DefaultS6
}

// EffectiveParams returns the parameters with every default filled in (for
// export and display; project.json keeps what was saved).
func (p *Project) EffectiveParams() Params {
	out := p.Params
	s3, s5, s6 := p.EffectiveS3(), p.EffectiveS5(), p.EffectiveS6()
	out.S3, out.S5, out.S6 = &s3, &s5, &s6
	s4 := S4Params{}
	if p.Params.S4 != nil {
		s4 = *p.Params.S4
		s4.Adducts = append([]string(nil), s4.Adducts...)
	}
	_ = s4.normalize()
	if len(s4.Adducts) == 0 {
		s4.Adducts = AdductsFor(s4.IonMode)
	}
	out.S4 = &s4
	return out
}
