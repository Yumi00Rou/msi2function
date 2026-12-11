// Package settings reads and writes the small preferences file
// (~/Library/Application Support/MSI2Function/settings.json).
package settings

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"

	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
)

// Settings are the user preferences shown on the Preferences page.
type Settings struct {
	Lang        string `json:"lang"` // "zh" | "en"
	DataRoot    string `json:"dataRoot"`
	Workers     int    `json:"workers"` // default spectral-matching workers for new projects
	Advanced    bool   `json:"advanced"`
	Notify      bool   `json:"notify"`
	RestoreLast bool   `json:"restoreLast"`
	// Theme is the appearance: "system" (default) | "light" | "dark".
	Theme string `json:"theme"`
	// ReferenceSource is where the reference pack is downloaded from: an
	// https:// URL of msidataset-reference-<ver>.tar.gz or a local file path.
	// TODO: fill DefaultReferenceSource once the pack is published (guide §7.5).
	ReferenceSource string `json:"referenceSource"`
	// DemoDataDir is the test data folder (demo_data_neg / _pos / _tools). Empty means
	// paths.DefaultDemoDataDir(): the bundled copy, or the repository's in development.
	DemoDataDir string `json:"demo_data_dir,omitempty"`
	// HistoryKeep is how many runs per step are kept for Restore (default 3).
	HistoryKeep int `json:"historyKeep,omitempty"`
}

// DefaultReferenceSource is the private Hugging Face dataset repo
// (uploaded 2026-12-08). Downloading needs a token with read access
// (internal/hftoken); without one the user picks a local file.
const DefaultReferenceSource = "https://huggingface.co/datasets/NanyangTechnologicalUniversity/msi2function/resolve/main/reference/msidataset-reference-2026.12.1.tar.gz"

// Defaults returns the settings used when no file exists.
func Defaults() Settings {
	w := 4
	if runtime.GOOS == "windows" {
		w = 1 // mclapply cannot fork on Windows (guide §13)
	}
	return Settings{Lang: "zh", DataRoot: paths.DefaultDataRoot(), Workers: w, Notify: true, RestoreLast: true, Theme: "system", ReferenceSource: DefaultReferenceSource}
}

// Load reads file (paths.SettingsFile() when empty). A missing file yields Defaults().
func Load(file string) (Settings, error) {
	if file == "" {
		file = paths.SettingsFile()
	}
	s := Defaults()
	b, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return Defaults(), err
	}
	d := Defaults()
	if s.DataRoot == "" {
		s.DataRoot = d.DataRoot
	}
	if s.Lang == "" {
		s.Lang = d.Lang
	}
	if s.Workers <= 0 {
		s.Workers = d.Workers
	}
	if s.ReferenceSource == "" {
		s.ReferenceSource = d.ReferenceSource
	}
	s.Theme = normTheme(s.Theme)
	s.HistoryKeep = clampKeep(s.HistoryKeep)
	return s, nil
}

// Save validates and writes s.
func Save(file string, s Settings) error {
	if file == "" {
		file = paths.SettingsFile()
	}
	if err := paths.ValidateDataRoot(s.DataRoot); err != nil {
		return err
	}
	if s.Lang != "zh" && s.Lang != "en" {
		s.Lang = "zh"
	}
	if s.Workers <= 0 {
		s.Workers = Defaults().Workers
	}
	s.Theme = normTheme(s.Theme)
	s.HistoryKeep = clampKeep(s.HistoryKeep)
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	return fsutil.WriteJSON(file, s)
}

// normTheme maps anything but "light" / "dark" to "system".
func normTheme(t string) string {
	if t == "light" || t == "dark" {
		return t
	}
	return "system"
}

// clampKeep keeps historyKeep in 1..20 (0 = not set: the default, 3).
func clampKeep(n int) int {
	switch {
	case n <= 0:
		return 0
	case n > 20:
		return 20
	}
	return n
}
