// Package paths is the only place that knows where things live on disk
// (CONTRACT.md §3, guide §9 and §13). Everything else asks this package.
package paths

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode"
)

const AppName = "MSI2Function"

// Overrides for development and tests (never needed in a packaged app).
const (
	EnvMicromamba = "MSI2FUNCTION_MICROMAMBA" // absolute path to micromamba
	EnvToolsSrc   = "MSI2FUNCTION_TOOLS_SRC"  // directory holding the bundled tools/ tree
	EnvDataRoot   = "MSI2FUNCTION_DATA_ROOT"  // overrides settings.json for one launch
	EnvSettings   = "MSI2FUNCTION_SETTINGS"   // overrides the settings.json location
	EnvDemoData   = "MSI2FUNCTION_DEMO_DATA"  // overrides the test data folder (demo_data)
)

// DefaultDataRoot is ~/MSI2Function on macOS/Linux and C:\MSI2Function on Windows.
func DefaultDataRoot() string {
	if runtime.GOOS == "windows" {
		drive := os.Getenv("SystemDrive")
		if drive == "" {
			drive = "C:"
		}
		return drive + `\` + AppName
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		home = "/tmp"
	}
	return filepath.Join(home, AppName)
}

// ValidateDataRoot rejects relative paths and paths with whitespace: conda
// activation scripts break when the env prefix contains spaces (guide §9).
func ValidateDataRoot(p string) error {
	if strings.TrimSpace(p) == "" {
		return errors.New("data root is empty")
	}
	if !filepath.IsAbs(p) {
		return fmt.Errorf("data root %q is not an absolute path", p)
	}
	for _, r := range p {
		if unicode.IsSpace(r) {
			return fmt.Errorf("data root %q contains a space", p)
		}
	}
	return nil
}

// SettingsFile is ~/Library/Application Support/MSI2Function/settings.json on
// macOS and %AppData%\MSI2Function\settings.json on Windows. It only records
// small preferences, so the space in "Application Support" does not matter.
func SettingsFile() string {
	if p := os.Getenv(EnvSettings); p != "" {
		return p
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = DefaultDataRoot()
	}
	return filepath.Join(dir, AppName, "settings.json")
}

// LogDir is ~/Library/Logs/MSI2Function on macOS, <config>/MSI2Function/logs elsewhere.
func LogDir() string {
	if runtime.GOOS == "darwin" {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, "Library", "Logs", AppName)
		}
	}
	return filepath.Join(filepath.Dir(SettingsFile()), "logs")
}

// resourcesDir is MSI2Function.app/Contents/Resources on macOS and the
// directory of the executable elsewhere.
func resourcesDir() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	dir := filepath.Dir(exe)
	if runtime.GOOS == "darwin" && filepath.Base(dir) == "MacOS" {
		return filepath.Join(filepath.Dir(dir), "Resources")
	}
	return dir
}

// Micromamba returns the absolute path of the bundled micromamba binary.
// macOS: MSI2Function.app/Contents/Resources/bin/micromamba;
// Windows: <install dir>\bin\micromamba.exe.
func Micromamba() string {
	if p := os.Getenv(EnvMicromamba); p != "" {
		return p
	}
	name := "micromamba"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(resourcesDir(), "bin", name)
}

// BundledToolsDir is the read-only tools/ tree shipped with the app (the
// release workflow copies repo tools/ into Contents/Resources/tools). Under
// `wails dev` the working directory is the repo root, so ./tools is the fallback.
func BundledToolsDir() string {
	if p := os.Getenv(EnvToolsSrc); p != "" {
		return p
	}
	p := filepath.Join(resourcesDir(), "tools")
	if fi, err := os.Stat(p); err == nil && fi.IsDir() {
		return p
	}
	if wd, err := os.Getwd(); err == nil {
		if fi, err := os.Stat(filepath.Join(wd, "tools")); err == nil && fi.IsDir() {
			return filepath.Join(wd, "tools")
		}
	}
	return p
}

// DefaultDemoDataDir is the bundled test data folder (demo_data): next to the
// bundled tools (Contents/Resources/demo_data, or beside the .exe), or the
// repository's demo_data when running from a checkout (wails dev, go test).
// settings.json "demo_data_dir" overrides it.
func DefaultDemoDataDir() string {
	if p := os.Getenv(EnvDemoData); p != "" {
		return p
	}
	cands := []string{filepath.Join(resourcesDir(), "demo_data")}
	if wd, err := os.Getwd(); err == nil {
		cands = append(cands, filepath.Join(wd, "demo_data"))
	}
	for _, p := range cands {
		if fi, err := os.Stat(p); err == nil && fi.IsDir() {
			return p
		}
	}
	return cands[0]
}

// Absolute paths of system tools: PATH is minimal when started from Finder.
const (
	Caffeinate = "/usr/bin/caffeinate"
	Xattr      = "/usr/bin/xattr"
)

// LockFileName is the platform-specific conda lock (tools/msidataset/locks/).
func LockFileName() string {
	switch runtime.GOOS + "/" + runtime.GOARCH {
	case "darwin/arm64":
		return "conda-osx-arm64.lock"
	case "darwin/amd64":
		return "conda-osx-64.lock"
	case "windows/amd64":
		return "conda-win-64.lock"
	case "linux/amd64":
		return "conda-linux-64.lock"
	}
	return "conda-" + runtime.GOOS + "-" + runtime.GOARCH + ".lock"
}

// Layout resolves the data-root tree of CONTRACT.md §3. Ext (optional) maps
// projects created in another folder to their location.
type Layout struct {
	Root string
	Ext  *Locations
}

func (l Layout) Tools() string          { return filepath.Join(l.Root, "tools") }
func (l Layout) Tool(id string) string  { return filepath.Join(l.Root, "tools", id) }
func (l Layout) Envs() string           { return filepath.Join(l.Root, "envs") }
func (l Layout) Env(name string) string { return filepath.Join(l.Root, "envs", name) }
func (l Layout) MsiEnv() string         { return l.Env("msidataset") }
func (l Layout) Reference() string      { return filepath.Join(l.Root, "reference") }
func (l Layout) Mamba() string          { return filepath.Join(l.Root, "mamba") }
func (l Layout) Condarc() string        { return filepath.Join(l.Root, "mamba", "condarc") }
func (l Layout) Projects() string       { return filepath.Join(l.Root, "projects") }
func (l Layout) Project(id string) string {
	if l.Ext != nil {
		if d, ok := l.Ext.Get(id); ok {
			return d
		}
	}
	return filepath.Join(l.Root, "projects", id)
}

// LocationsFile is where Ext is saved.
func (l Layout) LocationsFile() string { return filepath.Join(l.Root, "locations.json") }

// ProjectIDs lists the folders under projects/ plus the projects kept elsewhere.
func (l Layout) ProjectIDs() []string {
	seen := map[string]bool{}
	out := []string{}
	if ents, err := os.ReadDir(l.Projects()); err == nil {
		for _, e := range ents {
			if e.IsDir() && SafeID(e.Name()) {
				seen[e.Name()] = true
				out = append(out, e.Name())
			}
		}
	}
	if l.Ext != nil {
		for _, id := range l.Ext.IDs() {
			if !seen[id] {
				out = append(out, id)
			}
		}
	}
	return out
}
func (l Layout) ProjectData(id string) string { return filepath.Join(l.Project(id), "data") }
func (l Layout) Cache(id string) string       { return filepath.Join(l.Project(id), "cache") }
func (l Layout) Runs(id string) string        { return filepath.Join(l.Project(id), "runs") }
func (l Layout) Run(id, runID string) string  { return filepath.Join(l.Runs(id), runID) }

// MsiToolDir is the installed copy of tools/msidataset (run_stage.R, locks, vendor).
func (l Layout) MsiToolDir() string { return l.Tool("msidataset") }

// RunStageScript is the R entry point installed with the msi tool.
func (l Layout) RunStageScript() string { return filepath.Join(l.MsiToolDir(), "run_stage.R") }

// Ensure creates the top-level directories.
func (l Layout) Ensure() error {
	for _, d := range []string{l.Tools(), l.Envs(), l.Reference(), l.Mamba(), l.Projects()} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// MambaEnv returns the environment additions for every micromamba call: our
// own root prefix and condarc, never the user's conda.
func (l Layout) MambaEnv() []string {
	return []string{
		"MAMBA_ROOT_PREFIX=" + l.Mamba(),
		"CONDARC=" + l.Condarc(),
		"MAMBA_NO_BANNER=1",
	}
}

// SafeID reports whether s is usable as a single path element we created
// ourselves (project ids, run ids, tool ids).
func SafeID(s string) bool {
	if s == "" || s == "." || s == ".." || len(s) > 128 {
		return false
	}
	for _, r := range s {
		ok := r == '-' || r == '_' || r == '.' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
		if !ok {
			return false
		}
	}
	return true
}
