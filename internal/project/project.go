// Package project reads and writes projects/<id>/project.json
// (CONTRACT.md §4) and owns the step-status rules (CONTRACT.md §2).
package project

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
)

// Step status values (CONTRACT.md §2).
const (
	Ready        = "ready"
	Running      = "running"
	Done         = "done"
	Insufficient = "insufficient"
	Stale        = "stale"
	Blocked      = "blocked"
	Failed       = "failed"
	Stopped      = "stopped"
	Off          = "off"
)

// StepDef maps a UI step to run_pipeline stages (CONTRACT.md §1).
type StepDef struct {
	ID       string
	To       string
	Stages   []string
	NeedsRef bool
}

// StepDefs in pipeline order.
var StepDefs = []StepDef{
	{"s1", "read_msi_data", []string{"read_msi_data"}, false},
	{"s2", "define_roi", []string{"define_roi"}, false},
	{"s3", "detect_de_features", []string{"detect_de_features"}, false},
	{"s4", "match_spectral_library", []string{"generate_pseudo_ms2", "match_spectral_library"}, true},
	{"s5", "calculate_mfc", []string{"calculate_mfc"}, true},
	{"s6", "build_llm_evidence", []string{"embed_features", "select_k", "cluster_features", "select_representatives", "retrieve_neighbors", "build_llm_evidence"}, true},
}

// StepIndex returns the position of id in StepDefs, or -1.
func StepIndex(id string) int {
	for i, s := range StepDefs {
		if s.ID == id {
			return i
		}
	}
	return -1
}

// Def returns the definition of step id.
func Def(id string) (StepDef, bool) {
	i := StepIndex(id)
	if i < 0 {
		return StepDef{}, false
	}
	return StepDefs[i], true
}

// Data describes the imported data files (paths relative to the project dir).
type Data struct {
	Format string   `json:"format"` // "imzml" | "csv"
	Files  []string `json:"files"`
	Bytes  int64    `json:"bytes"`
	// CSV only (CONTRACT.md §5 input.mz): an m/z list file inside data/
	// (MzFile) or the values themselves (Mz).
	MzFile string    `json:"mzFile,omitempty"`
	Mz     []float64 `json:"mz,omitempty"`
	// Polarity read from the imzML ("negative" / "positive"; "" if not declared).
	// The import sets step 04's ion mode from it; the user can still change it.
	Polarity string `json:"polarity,omitempty"`
}

// Region is one label with its pixel count. LabelID and Color come from the
// region table (regions/regions.tsv); old projects have neither.
type Region struct {
	Name    string `json:"name"`
	Pixels  int    `json:"pixels"`
	LabelID int    `json:"labelId,omitempty"`
	Color   string `json:"color,omitempty"`
}

// RegionEdit is one step-02 region edit. Edits are applied in order on top of
// the raw labels (Labels.Raw), so undo is dropping the last one.
//
//	rename: From = [old name], To = new name
//	merge:  From = [two or more names], To = name of the merged region
type RegionEdit struct {
	Op   string   `json:"op"`
	From []string `json:"from"`
	To   string   `json:"to"`
}

// Region methods (params.s2.method and Labels.Method).
const (
	MethodSegmentation = "segmentation"
	MethodImport       = "import"
	MethodHE           = "he" // H&E registration (internal/he, app_he.go)
)

// Labels describes the step-02 regions: one label per data pixel in File
// (regions/labels.tsv; old projects: data/labels.tsv), x / y / region.
type Labels struct {
	File    string   `json:"file"`
	Regions []Region `json:"regions"`
	// Below: projects made since region methods exist (step 02 v2).
	Method     string       `json:"method,omitempty"`     // "import" | "segmentation" | "he"
	Source     string       `json:"source,omitempty"`     // imported file name, or e.g. "kmeans · k = 4"
	Raw        string       `json:"raw,omitempty"`        // regions/labels_raw.tsv (before edits)
	RawRegions []Region     `json:"rawRegions,omitempty"` // regions of Raw
	Edits      []RegionEdit `json:"edits,omitempty"`
	Unassigned int          `json:"unassigned"`      // data pixels without a label
	Total      int          `json:"total,omitempty"` // data pixels
	// UnassignedFraction = Unassigned / Total (0 when Total is unknown).
	UnassignedFraction float64 `json:"unassignedFraction"`
	// Segmentation parameters (method "segmentation"): method, k, seed, r, s.
	SegParams map[string]any `json:"segParams,omitempty"`
}

type S2Params struct {
	Reference  string   `json:"reference"`
	Comparison string   `json:"comparison"`
	Exclude    []string `json:"exclude"`
	// Method is how step 02 defines regions: "segmentation" | "import" | "he".
	// Only the UI uses it; it never makes a step stale.
	Method string `json:"method,omitempty"`
}

type S4Params struct {
	IonMode string `json:"ionMode"`
	Workers int    `json:"workers"`
	// msidataset 0.2.1.9002 params (zero = default, see params36.go).
	Adducts         []string `json:"adducts,omitempty"` // subset of AdductsFor(IonMode); empty = all
	MinRho          float64  `json:"minRho"`
	MinMzGap        float64  `json:"minMzGap"`
	PrecursorPPM    float64  `json:"precursorPpm"`
	FragmentPPM     float64  `json:"fragmentPpm"`
	MinMatchedPeaks int      `json:"minMatchedPeaks"`
}

func equalS4(a, b S4Params) bool {
	return a.IonMode == b.IonMode && a.Workers == b.Workers && equalStrings(a.Adducts, b.Adducts) &&
		a.MinRho == b.MinRho && a.MinMzGap == b.MinMzGap && a.PrecursorPPM == b.PrecursorPPM &&
		a.FragmentPPM == b.FragmentPPM && a.MinMatchedPeaks == b.MinMatchedPeaks
}

type Params struct {
	S2 *S2Params `json:"s2,omitempty"`
	S3 *S3Params `json:"s3,omitempty"`
	S4 *S4Params `json:"s4,omitempty"`
	S5 *S5Params `json:"s5,omitempty"`
	S6 *S6Params `json:"s6,omitempty"`
}

// StepState is the stored result of a step. Reason is only filled in views
// (GetProject) to explain "blocked".
type StepState struct {
	Status  string `json:"status"`
	LastRun string `json:"lastRun,omitempty"`
	Exit    *int   `json:"exit,omitempty"`
	// Error is the "ERROR: <message>" text of the last failed run.
	Error string `json:"error,omitempty"`
	// Note is the stage-status detail shown as a grey hint (CONTRACT.md §8),
	// e.g. "UNRESOLVED_REGIONS: liver_core" or "de_features: 0".
	Note   string `json:"note,omitempty"`
	Reason string `json:"reason,omitempty"`
}

// Project is project.json.
type Project struct {
	ID      string                `json:"id"`
	Name    string                `json:"name"`
	Desc    string                `json:"desc"`
	Created string                `json:"created"`
	Data    *Data                 `json:"data"`
	Labels  *Labels               `json:"labels"`
	Params  Params                `json:"params"`
	Steps   map[string]*StepState `json:"steps"`
	Plan    []string              `json:"plan"`
	// Filled in by the app for the UI only (never saved): project folder and
	// the time project.json last changed.
	Dir      string `json:"dir,omitempty"`
	Modified string `json:"modified,omitempty"`
}

// DefaultPlan is all six steps.
func DefaultPlan() []string {
	out := make([]string, len(StepDefs))
	for i, s := range StepDefs {
		out[i] = s.ID
	}
	return out
}

// New returns a fresh project with default parameters.
func New(id, name string, workers int, now time.Time) *Project {
	if workers <= 0 {
		workers = 4
	}
	return &Project{
		ID: id, Name: name, Created: now.UTC().Format(time.RFC3339),
		Params: Params{
			S4: &S4Params{IonMode: "negative", Workers: workers},
		},
		Steps: map[string]*StepState{},
		Plan:  DefaultPlan(),
	}
}

// ---------------------------------------------------------------- statuses

func hasResult(status string) bool { return status == Done || status == Insufficient }

// MarkStale marks steps with a result as stale. With all=true every step is
// affected (s4 ion mode, new data: guide §8.3 — the
// run_pipeline config hash changes, so the whole checkpoint chain is
// invalid). Otherwise fromStep and everything downstream is affected.
func MarkStale(p *Project, fromStep string, all bool) {
	start := 0
	if !all {
		start = StepIndex(fromStep)
		if start < 0 {
			return
		}
	}
	if p.Steps == nil {
		p.Steps = map[string]*StepState{}
	}
	for _, s := range StepDefs[start:] {
		if st := p.Steps[s.ID]; st != nil && hasResult(st.Status) {
			st.Status = Stale
		}
	}
}

// Requirements says what the environment provides for computing views.
type Requirements struct {
	MsiInstalled bool
	RefInstalled bool
}

// View returns a copy of p whose Steps hold the effective status of every
// step: stored results win; otherwise ready/blocked/off are derived.
func View(p *Project, req Requirements) *Project {
	cp := *p
	// The UI always gets both parameter objects (a new project has no s2 yet).
	if cp.Params.S2 == nil {
		cp.Params.S2 = &S2Params{Exclude: []string{}}
	} else {
		s2 := *cp.Params.S2
		if s2.Exclude == nil {
			s2.Exclude = []string{}
		}
		cp.Params.S2 = &s2
	}
	// Step 02 method: what the regions came from, else segmentation for a new project.
	if cp.Params.S2.Method == "" {
		switch {
		case p.Labels != nil && p.Labels.Method != "":
			cp.Params.S2.Method = p.Labels.Method
		case p.Labels != nil:
			cp.Params.S2.Method = MethodImport
		default:
			cp.Params.S2.Method = MethodSegmentation
		}
	}
	if p.Labels != nil {
		l := *p.Labels
		l.Regions = WithDefaults(l.Regions)
		l.RawRegions = WithDefaults(l.RawRegions)
		if l.Edits == nil {
			l.Edits = []RegionEdit{}
		}
		cp.Labels = &l
	}
	if cp.Params.S4 == nil {
		cp.Params.S4 = &S4Params{IonMode: "negative", Workers: 4}
	}
	if cp.Plan == nil {
		cp.Plan = DefaultPlan()
	}
	cp.Steps = map[string]*StepState{}
	inPlan := map[string]bool{}
	for _, id := range p.Plan {
		inPlan[id] = true
	}
	prevOK := true
	for _, def := range StepDefs {
		var st StepState
		if s := p.Steps[def.ID]; s != nil {
			st = *s
			st.Reason = ""
		}
		reason := blockReason(p, def, req)
		switch {
		case !inPlan[def.ID]:
			st.Status = Off
		case st.Status == "" || st.Status == Ready || st.Status == Blocked:
			if reason == "" && !prevOK {
				reason = "upstream"
			}
			if reason != "" {
				st.Status, st.Reason = Blocked, reason
			} else {
				st.Status = Ready
			}
		}
		if inPlan[def.ID] {
			prevOK = st.Status == Done
		}
		cp.Steps[def.ID] = &st
	}
	return &cp
}

// blockReason is a short machine code the UI translates.
func blockReason(p *Project, def StepDef, req Requirements) string {
	if !req.MsiInstalled {
		return "tool:msi"
	}
	if def.NeedsRef && !req.RefInstalled {
		return "tool:ref"
	}
	switch def.ID {
	case "s1":
		if p.Data == nil || len(p.Data.Files) == 0 {
			return "data"
		}
	case "s2", "s3":
		if p.Labels == nil {
			return "labels"
		}
		if p.Params.S2 == nil || p.Params.S2.Reference == "" || p.Params.S2.Comparison == "" {
			return "params:s2"
		}
	}
	return ""
}

// ---------------------------------------------------------------- params

// ApplyParams validates raw (JSON of the step's params object) and stores
// it. It marks steps stale per CONTRACT.md §2 and reports whether anything changed.
func ApplyParams(p *Project, stepID string, raw []byte) (bool, error) {
	switch stepID {
	case "s2":
		var v S2Params
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("区域参数格式不对。", err)
		}
		var old S2Params
		if p.Params.S2 != nil {
			old = *p.Params.S2
		}
		if v.Method == "" {
			v.Method = old.Method
		}
		switch v.Method {
		case "", MethodSegmentation, MethodImport, MethodHE:
		default:
			return false, apperr.Msg(fmt.Sprintf("未知的区域定义方式 %s。", v.Method))
		}
		if equalS2(old, v) {
			// Same regions: at most the method (a view setting) changed.
			if old.Method == v.Method {
				return false, nil
			}
			old.Method = v.Method
			if old.Exclude == nil {
				old.Exclude = []string{}
			}
			p.Params.S2 = &old
			return true, nil
		}
		if err := validateS2(p, &v); err != nil {
			return false, err
		}
		p.Params.S2 = &v
		// msidataset >= 0.2.1.9002 keys each stage on what it reads: the compared
		// regions and the exclusions start at define_roi / detect_de_features.
		MarkStale(p, "s2", false)
	case "s3", "s5", "s6":
		return applyParams36(p, stepID, raw)
	case "s4":
		var v S4Params
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("第 04 步参数格式不对。", err)
		}
		if err := v.normalize(); err != nil {
			return false, err
		}
		old := p.Params.S4
		if old != nil && equalS4(*old, v) {
			return false, nil
		}
		p.Params.S4 = &v
		if old != nil && equalS4(*old, S4Params{IonMode: v.IonMode, Workers: old.Workers, Adducts: v.Adducts, MinRho: v.MinRho,
			MinMzGap: v.MinMzGap, PrecursorPPM: v.PrecursorPPM, FragmentPPM: v.FragmentPPM, MinMatchedPeaks: v.MinMatchedPeaks}) {
			return true, nil // only the number of workers changed: results are the same, nothing is stale
		}
		MarkStale(p, "s4", false)
	case "plan":
		// The run plan only; upstream statuses are not touched (CONTRACT.md §8).
		var v struct {
			Plan []string `json:"plan"`
		}
		if err := json.Unmarshal(raw, &v); err != nil {
			return false, apperr.New("运行计划格式不对。", err)
		}
		want := map[string]bool{}
		for _, id := range v.Plan {
			if StepIndex(id) < 0 {
				return false, apperr.Msg(fmt.Sprintf("未知步骤 %s。", id))
			}
			want[id] = true
		}
		plan := []string{}
		for _, d := range StepDefs {
			if want[d.ID] {
				plan = append(plan, d.ID)
			}
		}
		if equalStrings(plan, p.Plan) {
			return false, nil
		}
		p.Plan = plan
	default:
		return false, apperr.Msg(fmt.Sprintf("步骤 %s 没有可保存的参数。", stepID))
	}
	return true, nil
}

// Palette is the categorical palette of the UI (frontend colormaps.ts
// CATEGORICAL): region i without its own colour gets Palette[i % 12], so
// segmentation cluster i has the same colour in the Tools result and in step 02.
var Palette = []string{
	"#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#999999",
	"#882255", "#44AA99", "#AA4499", "#117733",
}

// WithDefaults returns a copy of rs where a missing label id is the position
// (1-based) and a missing colour comes from Palette.
func WithDefaults(rs []Region) []Region {
	if rs == nil {
		return nil
	}
	out := make([]Region, len(rs))
	for i, r := range rs {
		if r.LabelID == 0 {
			r.LabelID = i + 1
		}
		if r.Color == "" {
			r.Color = Palette[i%len(Palette)]
		}
		out[i] = r
	}
	return out
}

// DefaultS2 picks the two largest regions after a label import: the largest
// is the reference, the next the comparison. Nil with fewer than two regions.
// Regions named like VESSEL / background are never picked and are put in
// Exclude (the bundled demo uses exactly this: cortex / medulla, exclude VESSEL).
func DefaultS2(regions []Region) *S2Params {
	rs := append([]Region(nil), regions...)
	sort.SliceStable(rs, func(i, j int) bool { return rs[i].Pixels > rs[j].Pixels })
	var pick []string
	ex := []string{}
	for _, r := range rs {
		switch strings.ToLower(r.Name) {
		case "vessel", "vessels", "background", "bg", "exclude", "excluded":
			ex = append(ex, r.Name)
			continue
		}
		if len(pick) < 2 {
			pick = append(pick, r.Name)
		}
	}
	if len(pick) < 2 {
		return nil
	}
	return &S2Params{Reference: pick[0], Comparison: pick[1], Exclude: ex}
}

func validateS2(p *Project, v *S2Params) error {
	v.Reference = strings.TrimSpace(v.Reference)
	v.Comparison = strings.TrimSpace(v.Comparison)
	if v.Reference == "" || v.Comparison == "" {
		return apperr.Msg("请选择参照区和对比区。")
	}
	if v.Reference == v.Comparison {
		return apperr.Msg("参照区和对比区不能是同一个区域。")
	}
	if v.Exclude == nil {
		v.Exclude = []string{}
	}
	ex := v.Exclude[:0]
	seen := map[string]bool{}
	for _, e := range v.Exclude {
		e = strings.TrimSpace(e)
		if e == "" || e == v.Reference || e == v.Comparison || seen[e] {
			continue
		}
		seen[e] = true
		ex = append(ex, e)
	}
	v.Exclude = ex
	if p.Labels != nil {
		known := map[string]bool{}
		for _, r := range p.Labels.Regions {
			known[r.Name] = true
		}
		for _, n := range []string{v.Reference, v.Comparison} {
			if !known[n] {
				return apperr.Msg(fmt.Sprintf("标注文件里没有区域 %q。", n))
			}
		}
	}
	return nil
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalS2(a, b S2Params) bool {
	if a.Reference != b.Reference || a.Comparison != b.Comparison || len(a.Exclude) != len(b.Exclude) {
		return false
	}
	x := append([]string(nil), a.Exclude...)
	y := append([]string(nil), b.Exclude...)
	sort.Strings(x)
	sort.Strings(y)
	for i := range x {
		if x[i] != y[i] {
			return false
		}
	}
	return true
}

// ---------------------------------------------------------------- store

// Store serialises read-modify-write access to project.json files.
type Store struct {
	Layout paths.Layout
	mu     sync.Mutex
	now    func() time.Time
}

func NewStore(l paths.Layout) *Store { return &Store{Layout: l, now: time.Now} }

func (s *Store) file(id string) string { return filepath.Join(s.Layout.Project(id), "project.json") }

// ErrNotFound is returned for unknown project ids.
var ErrNotFound = errors.New("project not found")

func (s *Store) read(id string) (*Project, error) {
	if !paths.SafeID(id) {
		return nil, apperr.New("项目编号不合法。", fmt.Errorf("bad project id %q", id))
	}
	var p Project
	if err := fsutil.ReadJSON(s.file(id), &p); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, apperr.New("找不到这个项目，可能已被删除。", ErrNotFound)
		}
		return nil, apperr.New("项目文件读不出来，可能已损坏。", err)
	}
	if p.Steps == nil {
		p.Steps = map[string]*StepState{}
	}
	if p.Plan == nil {
		p.Plan = DefaultPlan()
	}
	return &p, nil
}

func (s *Store) write(p *Project) error {
	if err := fsutil.WriteJSON(s.file(p.ID), p); err != nil {
		return apperr.New("项目文件保存失败。", err)
	}
	return nil
}

// Get reads a project.
func (s *Store) Get(id string) (*Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read(id)
}

// Update applies fn to the stored project and writes it back if fn succeeds.
func (s *Store) Update(id string, fn func(*Project) error) (*Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.read(id)
	if err != nil {
		return nil, err
	}
	if err := fn(p); err != nil {
		return nil, err
	}
	if err := s.write(p); err != nil {
		return nil, err
	}
	return p, nil
}

// List returns all readable projects, newest first. Unreadable folders are skipped.
func (s *Store) List() ([]*Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []*Project{}
	for _, id := range s.Layout.ProjectIDs() {
		if p, err := s.read(id); err == nil {
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Created > out[j].Created })
	return out, nil
}

// Create makes projects/<id>/ with data/, cache/, runs/ and project.json.
func (s *Store) Create(name, desc string, workers int) (*Project, error) {
	return s.CreateAt(name, desc, "", workers)
}

// CreateAt is Create with a parent folder: "" (or the default projects folder)
// keeps the project under <root>/projects; otherwise it goes to
// <location>/<id> and is recorded in Layout.Ext.
func (s *Store) CreateAt(name, desc, location string, workers int) (*Project, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, apperr.Msg("项目名称不能为空。")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	base := Slug(name)
	if base == "" {
		base = "p-" + now.Format("20060102-150405")
	}
	location = strings.TrimSpace(location)
	if location != "" {
		location = filepath.Clean(location)
		if !filepath.IsAbs(location) {
			return nil, apperr.Msg("保存位置必须是完整路径。")
		}
		if rel, err := filepath.Rel(s.Layout.Projects(), location); err == nil && rel == "." {
			location = ""
		}
	}
	if location != "" {
		if fi, err := os.Stat(location); err != nil || !fi.IsDir() {
			return nil, apperr.New("保存位置不存在。", err)
		}
		if s.Layout.Ext == nil {
			return nil, apperr.Msg("无法在其他位置创建项目。")
		}
	}
	parent := s.Layout.Projects()
	if location != "" {
		parent = location
	}
	for _, other := range s.Layout.ProjectIDs() {
		if !strings.EqualFold(filepath.Clean(filepath.Dir(s.Layout.Project(other))), filepath.Clean(parent)) {
			continue
		}
		if q, err := s.read(other); err == nil && strings.EqualFold(strings.TrimSpace(q.Name), name) {
			return nil, apperr.Msg("这个位置已有同名项目。")
		}
	}
	taken := func(id string) bool {
		if fsutil.Exists(s.Layout.Project(id)) || fsutil.Exists(filepath.Join(s.Layout.Projects(), id)) {
			return true
		}
		return location != "" && fsutil.Exists(filepath.Join(location, id))
	}
	id := base
	for i := 2; taken(id); i++ {
		id = fmt.Sprintf("%s-%d", base, i)
	}
	if location != "" {
		if err := s.Layout.Ext.Set(id, filepath.Join(location, id)); err != nil {
			return nil, apperr.New("无法记录项目位置。", err)
		}
	}
	for _, d := range []string{s.Layout.ProjectData(id), s.Layout.Cache(id), s.Layout.Runs(id)} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			if location != "" {
				_ = s.Layout.Ext.Remove(id)
			}
			return nil, apperr.New("无法创建项目文件夹，请检查数据目录是否可写。", err)
		}
	}
	p := New(id, name, workers, now)
	p.Desc = strings.TrimSpace(desc)
	if err := s.write(p); err != nil {
		return nil, err
	}
	return p, nil
}

// Rename changes the display name (the id and folder stay).
func (s *Store) Rename(id, name string) (*Project, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, apperr.Msg("项目名称不能为空。")
	}
	return s.Update(id, func(p *Project) error { p.Name = name; return nil })
}

// DeletedDir is the folder, beside the project folders, that holds deleted
// projects until they go to the recycle bin. "~" is not a valid project id
// character, so it never shows up as a project.
const DeletedDir = "~deleted"

// Deleted is a project taken out of the list but not yet in the recycle bin.
type Deleted struct {
	ID       string
	Orig     string // the project folder it came from
	Staged   string // <parent>/~deleted/<nanos>/<id>
	External bool   // it lived outside <root>/projects (locations.json entry)
}

// Delete takes a project out of the list by moving its folder to
// <parent>/~deleted/<nanos>/<id> (a rename, so it is instant and stays on the
// same disk). Undelete puts it back; PurgeDeleted sends it to the recycle bin.
func (s *Store) Delete(id string) (*Deleted, error) {
	if !paths.SafeID(id) {
		return nil, apperr.Msg("项目编号不合法。")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir := s.Layout.Project(id)
	if !fsutil.Exists(filepath.Join(dir, "project.json")) {
		return nil, apperr.New("找不到这个项目，可能已被删除。", ErrNotFound)
	}
	d := &Deleted{ID: id, Orig: dir,
		Staged: filepath.Join(filepath.Dir(dir), DeletedDir, strconv.FormatInt(time.Now().UnixNano(), 10), id)}
	if s.Layout.Ext != nil {
		_, d.External = s.Layout.Ext.Get(id)
	}
	if err := os.MkdirAll(filepath.Dir(d.Staged), 0o755); err != nil {
		return nil, apperr.New("删除项目失败。", err)
	}
	if err := os.Rename(dir, d.Staged); err != nil {
		_ = os.Remove(filepath.Dir(d.Staged))
		return nil, apperr.New("删除项目失败，可能有文件正被其他程序占用。", err)
	}
	if d.External {
		_ = s.Layout.Ext.Remove(id)
	}
	return d, nil
}

// Undelete moves a deleted project back to where it was.
func (s *Store) Undelete(d *Deleted) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if fsutil.Exists(d.Orig) {
		return apperr.Msg("原位置已有同名文件夹，无法恢复。")
	}
	if err := os.Rename(d.Staged, d.Orig); err != nil {
		return apperr.New("恢复项目失败。", err)
	}
	_ = os.Remove(filepath.Dir(d.Staged))
	_ = os.Remove(filepath.Dir(filepath.Dir(d.Staged)))
	if d.External && s.Layout.Ext != nil {
		_ = s.Layout.Ext.Set(d.ID, d.Orig)
	}
	return nil
}

// PurgeDeleted sends a deleted project to the system recycle bin. If that is
// not possible the folder stays in ~deleted (nothing is lost) and the error says so.
func PurgeDeleted(d *Deleted) error {
	if !fsutil.Exists(d.Staged) {
		return nil
	}
	if err := fsutil.MoveToTrash(d.Staged); err != nil {
		return err
	}
	_ = os.Remove(filepath.Dir(d.Staged))
	_ = os.Remove(filepath.Dir(filepath.Dir(d.Staged)))
	return nil
}

// LeftoverDeleted lists projects deleted in an earlier session whose move to the
// recycle bin did not happen (the app quit or crashed within the undo window).
func (s *Store) LeftoverDeleted() []*Deleted {
	var out []*Deleted
	base := filepath.Join(s.Layout.Projects(), DeletedDir)
	stamps, _ := os.ReadDir(base)
	for _, st := range stamps {
		ids, _ := os.ReadDir(filepath.Join(base, st.Name()))
		for _, e := range ids {
			if e.IsDir() {
				out = append(out, &Deleted{ID: e.Name(), Staged: filepath.Join(base, st.Name(), e.Name())})
			}
		}
	}
	return out
}

// RecoverInterrupted turns "running" left over from a crash into "stopped".
func (s *Store) RecoverInterrupted() {
	ps, _ := s.List()
	for _, p := range ps {
		dirty := false
		for _, st := range p.Steps {
			if st.Status == Running {
				st.Status = Stopped
				dirty = true
			}
		}
		if dirty {
			_, _ = s.Update(p.ID, func(q *Project) error {
				for _, st := range q.Steps {
					if st.Status == Running {
						st.Status = Stopped
					}
				}
				return nil
			})
		}
	}
}

// Slug turns a display name into an ASCII id; non-ASCII names give "".
func Slug(name string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(name) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			dash = false
		case !dash && b.Len() > 0:
			b.WriteByte('-')
			dash = true
		}
	}
	out := strings.TrimRight(b.String(), "-")
	if len(out) > 48 {
		out = strings.TrimRight(out[:48], "-")
	}
	return out
}
