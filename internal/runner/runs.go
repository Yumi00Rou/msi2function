package runner

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
)

// ListRuns returns the runs of a project, newest first.
// An empty projectID lists the runs of every project (the Runs page's
// "All projects" view and the frontend's boot call).
func ListRuns(l paths.Layout, projectID string) ([]RunInfo, error) {
	if projectID == "" {
		ents, err := os.ReadDir(l.Projects())
		if errors.Is(err, os.ErrNotExist) {
			return []RunInfo{}, nil
		}
		if err != nil {
			return nil, apperr.New("运行记录读不出来。", err)
		}
		all := []RunInfo{}
		for _, e := range ents {
			if !e.IsDir() || !paths.SafeID(e.Name()) {
				continue
			}
			rs, err := ListRuns(l, e.Name())
			if err != nil {
				return nil, err
			}
			all = append(all, rs...)
		}
		sort.Slice(all, func(i, j int) bool { return all[i].Started > all[j].Started })
		return all, nil
	}
	if !paths.SafeID(projectID) {
		return nil, apperr.Msg("项目编号不合法。")
	}
	ents, err := os.ReadDir(l.Runs(projectID))
	if errors.Is(err, os.ErrNotExist) {
		return []RunInfo{}, nil
	}
	if err != nil {
		return nil, apperr.New("运行记录读不出来。", err)
	}
	out := []RunInfo{}
	for _, e := range ents {
		if !e.IsDir() || !paths.SafeID(e.Name()) {
			continue
		}
		var ri RunInfo
		if err := fsutil.ReadJSON(filepath.Join(l.Run(projectID, e.Name()), "run.json"), &ri); err != nil {
			// Folder without run.json: derive what we can from the name.
			ri = RunInfo{RunID: e.Name(), ProjectID: projectID, Status: "failed"}
			if i := strings.LastIndex(e.Name(), "-"); i > 0 {
				ri.StepID = e.Name()[i+1:]
			}
		}
		out = append(out, ri)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].RunID > out[j].RunID })
	return out, nil
}

// MaxLogBytes is how much of run.log GetRunLog returns (the tail).
const MaxLogBytes = 2 << 20

// GetRunLogLines returns the tail of run.log as lines (frontend: string[]).
func GetRunLogLines(l paths.Layout, runID string) ([]string, error) {
	s, err := GetRunLog(l, runID)
	if err != nil {
		return nil, err
	}
	s = strings.TrimRight(s, "\r\n")
	if s == "" {
		return []string{}, nil
	}
	return strings.Split(s, "\n"), nil
}

// GetRunLog returns (the tail of) runs/<runId>/run.log.
func GetRunLog(l paths.Layout, runID string) (string, error) {
	projectID, err := FindRun(l, runID)
	if err != nil {
		return "", err
	}
	f, err := os.Open(filepath.Join(l.Run(projectID, runID), "run.log"))
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", apperr.New("日志读不出来。", err)
	}
	defer f.Close()
	st, _ := f.Stat()
	cut := st != nil && st.Size() > MaxLogBytes
	if cut {
		if _, err := f.Seek(st.Size()-MaxLogBytes, io.SeekStart); err != nil {
			return "", apperr.New("日志读不出来。", err)
		}
	}
	b, err := io.ReadAll(f)
	if err != nil {
		return "", apperr.New("日志读不出来。", err)
	}
	if cut {
		if i := strings.IndexByte(string(b), '\n'); i >= 0 {
			b = b[i+1:] // drop the partial first line
		}
	}
	return string(b), nil
}

// FindRun locates runs/<runId> across all projects (runIds are unique in
// practice because they carry a timestamp; the newest project wins on a tie).
func FindRun(l paths.Layout, runID string) (projectID string, err error) {
	if !paths.SafeID(runID) {
		return "", apperr.Msg("运行编号不合法。")
	}
	matches, _ := filepath.Glob(filepath.Join(l.Projects(), "*", "runs", runID))
	for _, m := range matches {
		id := filepath.Base(filepath.Dir(filepath.Dir(m)))
		if paths.SafeID(id) {
			projectID = id
		}
	}
	if projectID == "" {
		return "", apperr.Msg("找不到这次运行的记录。")
	}
	return projectID, nil
}

// Result is what GetResult returns (CONTRACT.md §8):
// {kind: table|json|image, columns?, rows?, total?, data?, path?}.
type Result struct {
	Name      string     `json:"name"`
	Kind      string     `json:"kind"`            // table | json | image | text
	Columns   []string   `json:"columns"`         // tables: always [] or more (null for other kinds)
	Rows      [][]string `json:"rows"`            // tables: always [] or more; no omitempty (it drops empty slices)
	Total     *int       `json:"total,omitempty"` // tables: all data rows
	Truncated bool       `json:"truncated,omitempty"`
	// Data: image -> "data:image/png;base64,…"; json -> the parsed value;
	// text -> the string. Omitted when the file exceeds MaxInlineBytes.
	Data any    `json:"data,omitempty"`
	Path string `json:"path"` // absolute path (for "show in Finder")
}

// MaxResultRows is the number of table rows sent to the UI.
const MaxResultRows = 500

// MaxInlineBytes caps images and text sent inline.
const MaxInlineBytes = 20 << 20

// GetResult reads runs/<runId>/outputs/<name>. name may contain "/" for
// sub-folders (evidence/<module>.json) but must stay inside outputs/.
// name "" returns manifest.json.
func GetResult(l paths.Layout, runID, name string) (*Result, error) {
	projectID, err := FindRun(l, runID)
	if err != nil {
		return nil, err
	}
	if name == "" {
		name = "manifest.json"
	}
	clean := filepath.Clean(filepath.FromSlash(name))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || filepath.VolumeName(clean) != "" {
		return nil, apperr.Msg("结果文件名不合法。")
	}
	full := filepath.Join(l.Run(projectID, runID), "outputs", clean)
	st, err := os.Stat(full)
	if err != nil {
		return nil, apperr.New("找不到这个结果文件。", err)
	}
	res := &Result{Name: name, Path: full}
	ext := strings.ToLower(filepath.Ext(clean))
	switch ext {
	case ".tsv", ".csv":
		res.Kind = "table"
		sep := string(rune(9)) // tab
		if ext == ".csv" {
			sep = ","
		}
		if err := readTable(full, sep, res); err != nil {
			return nil, apperr.New("结果表读不出来。", err)
		}
	case ".png", ".jpg", ".jpeg", ".svg":
		res.Kind = "image"
		if st.Size() > MaxInlineBytes {
			res.Truncated = true
			return res, nil // UI falls back to "open file"
		}
		b, err := os.ReadFile(full)
		if err != nil {
			return nil, apperr.New("图片读不出来。", err)
		}
		mime := map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml"}[ext]
		res.Data = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b)
	default:
		res.Kind = "text"
		if ext == ".json" {
			res.Kind = "json"
		}
		if st.Size() > MaxInlineBytes {
			res.Truncated = true
			return res, nil
		}
		b, err := os.ReadFile(full)
		if err != nil {
			return nil, apperr.New("结果文件读不出来。", err)
		}
		if res.Kind == "json" {
			var v any
			if err := json.Unmarshal(b, &v); err != nil {
				return nil, apperr.New("结果文件不是有效的 JSON。", err)
			}
			res.Data = v
		} else {
			res.Data = string(b)
		}
	}
	return res, nil
}

// readTable reads the header, the first MaxResultRows rows and counts the rest.
// Simple split: outputs are written by our own write_outputs() without
// embedded separators or quotes.
func readTable(path, sep string, res *Result) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 64<<20)
	first := true
	total := 0
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if first {
			res.Columns = strings.Split(strings.TrimPrefix(line, string(rune(0xFEFF))), sep)
			first = false
			continue
		}
		if line == "" {
			continue
		}
		total++
		if len(res.Rows) < MaxResultRows {
			res.Rows = append(res.Rows, strings.Split(line, sep))
		}
	}
	// A header-only table (e.g. no spectral hits) must still send [] so the
	// UI never sees a missing rows field (white-screen bug, 2026-12-08).
	if res.Columns == nil {
		res.Columns = []string{}
	}
	if res.Rows == nil {
		res.Rows = [][]string{}
	}
	res.Total = &total
	res.Truncated = total > len(res.Rows)
	if err := sc.Err(); err != nil {
		return fmt.Errorf("%s: %w", filepath.Base(path), err)
	}
	return nil
}

// Manifest is outputs/manifest.json (CONTRACT.md §7). Status is "" for
// null, a stage status such as UNRESOLVED_REGIONS, or "ERROR".
type Manifest struct {
	Step     string           `json:"step"`
	Status   string           `json:"status"`
	Error    string           `json:"error,omitempty"`
	To       string           `json:"to,omitempty"`
	Files    []ManifestFile   `json:"files"`
	Skipped  []map[string]any `json:"skipped,omitempty"`
	Counts   map[string]any   `json:"counts,omitempty"`
	Details  map[string]any   `json:"details,omitempty"`
	Versions map[string]any   `json:"versions,omitempty"`
}

type ManifestFile struct {
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Rows  int    `json:"rows,omitempty"`
	Title string `json:"title,omitempty"`
}

// ReadManifest reads outputs/manifest.json from outDir.
func ReadManifest(outDir string) (*Manifest, error) {
	var m Manifest
	if err := fsutil.ReadJSON(filepath.Join(outDir, "manifest.json"), &m); err != nil {
		return nil, err
	}
	return &m, nil
}

// Note summarises a manifest for project.json steps.sN.note: the stage
// status plus its details (e.g. "UNRESOLVED_REGIONS: missing_regions=a, b"),
// or "de_features: 0" when a normal run found no differential features.
func (m *Manifest) Note() string {
	if m.Status != "" && m.Status != "ERROR" {
		var parts []string
		keys := make([]string, 0, len(m.Details))
		for k := range m.Details {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			parts = append(parts, k+"="+detailString(m.Details[k]))
		}
		if len(parts) == 0 {
			return m.Status
		}
		return m.Status + ": " + strings.Join(parts, "; ")
	}
	if m.Status == "" {
		if v, ok := m.Counts["de_features"].(float64); ok && v == 0 {
			return "de_features: 0"
		}
	}
	return ""
}

func detailString(v any) string {
	switch x := v.(type) {
	case []any:
		s := make([]string, len(x))
		for i, e := range x {
			s[i] = fmt.Sprint(e)
		}
		return strings.Join(s, ", ")
	default:
		return fmt.Sprint(x)
	}
}
