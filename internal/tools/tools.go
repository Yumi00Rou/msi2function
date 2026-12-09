// Package tools installs, lists and removes the two tools of CONTRACT.md §8:
//
//	msi  msidataset analysis environment (micromamba env + vendored R packages)
//	ref  msidataset reference pack (download, extract, SHA-256 verify)
//
// Installs of different tools may run in parallel; each reports
// tool:progress and finishes with tool:done.
package tools

import (
	"context"
	"errors"
	"fmt"
	"msi2function/internal/devmode"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"msi2function/internal/apperr"
	"msi2function/internal/events"
	"msi2function/internal/fsutil"
	"msi2function/internal/paths"
	"msi2function/internal/settings"
)

const (
	IDMsi = "msi"
	IDRef = "ref"
)

// Phases of tool:progress (CONTRACT.md §8).
const (
	PhaseDownload = "download"
	PhaseExtract  = "extract"
	PhaseVerify   = "verify"
	PhaseTrial    = "trial"
)

// Info is one row on the Tools page.
type Info struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"` // analysis | reference | shiny
	Name      string `json:"name"`
	NameEn    string `json:"nameEn"`
	Installed bool   `json:"installed"`
	Version   string `json:"version"`
	Bytes     int64  `json:"bytes"`
	Supported bool   `json:"supported"`
	Busy      bool   `json:"busy"`
	// UpdateAvailable: the installed msidataset differs from the bundled tool.yaml version.
	UpdateAvailable bool `json:"updateAvailable,omitempty"`
	// Resources (ref only): which ion-mode resources the installed pack has.
	Resources   *Resources `json:"resources,omitempty"`
	Path        string     `json:"path"`
	Unsupported string     `json:"unsupported,omitempty"` // why not supported
}

type Resources struct {
	Negative bool `json:"negative"`
	Positive bool `json:"positive"`
}

// MsiState is tools/msidataset/installed.json.
type MsiState struct {
	Version     string `json:"version"`
	Lock        string `json:"lock"`
	InstalledAt string `json:"installedAt"`
}

// RefState is reference/installed.json.
type RefState struct {
	Version     string `json:"version"`
	Root        string `json:"root"` // MSIDATASET_REFERENCE_ROOT
	Positive    bool   `json:"positive"`
	InstalledAt string `json:"installedAt"`
}

// Manager runs tool jobs.
type Manager struct {
	Layout   paths.Layout
	Emitter  events.Emitter
	Settings func() settings.Settings
	// Bundled is the read-only tools/ tree shipped with the app.
	Bundled string
	// Dev, when non-nil, reports the local R install as the "msi" tool and
	// MSI2FUNCTION_REF_ROOT as the "ref" tool (see internal/devmode).
	Dev *devmode.Dev
	// Micromamba is the absolute path of micromamba.
	Micromamba string

	mu   sync.Mutex
	jobs map[string]context.CancelFunc
}

// NewManager returns a Manager using the bundled paths.
func NewManager(l paths.Layout, em events.Emitter, s func() settings.Settings) *Manager {
	b := paths.BundledToolsDir()
	return &Manager{Layout: l, Emitter: em, Settings: s, Bundled: b, Dev: devmode.FromEnv(b), Micromamba: paths.Micromamba(), jobs: map[string]context.CancelFunc{}}
}

func (m *Manager) msiStateFile() string {
	return filepath.Join(m.Layout.MsiToolDir(), "installed.json")
}
func (m *Manager) refStateFile() string { return filepath.Join(m.Layout.Reference(), "installed.json") }

// Msi returns the installed state of the analysis environment (nil if not installed).
func (m *Manager) Msi() *MsiState {
	if m.Dev != nil {
		return &MsiState{Version: devmode.ToolVersion, Lock: "local R"}
	}
	var s MsiState
	if fsutil.ReadJSON(m.msiStateFile(), &s) != nil || !fsutil.Exists(m.Layout.MsiEnv()) {
		return nil
	}
	return &s
}

// Ref returns the installed reference pack (nil if not installed).
func (m *Manager) Ref() *RefState {
	if m.Dev != nil && m.Dev.RefRoot != "" {
		// Same rule as an installed pack: positive mode needs positive/resources.yaml.
		pos := fsutil.Exists(filepath.Join(m.Dev.RefRoot, "positive", "resources.yaml"))
		return &RefState{Version: devmode.RefVersion, Root: m.Dev.RefRoot, Positive: pos}
	}
	var s RefState
	if fsutil.ReadJSON(m.refStateFile(), &s) != nil || !fsutil.Exists(s.Root) {
		return nil
	}
	return &s
}

func (m *Manager) bundledLock() string {
	return filepath.Join(m.Bundled, "msidataset", "locks", paths.LockFileName())
}

// List returns both tools with their state and size.
func (m *Manager) List() []Info {
	m.mu.Lock()
	busy := map[string]bool{}
	for id := range m.jobs {
		busy[id] = true
	}
	m.mu.Unlock()

	msi := Info{ID: IDMsi, Kind: "analysis", Name: "msidataset 分析环境", NameEn: "msidataset analysis environment", Supported: true, Busy: busy[IDMsi], Path: m.Layout.MsiEnv()}
	if m.Dev != nil {
		msi.Path = m.Dev.Rscript
	} else if !fsutil.Exists(m.bundledLock()) {
		msi.Supported = false
		msi.Unsupported = "no lock file " + paths.LockFileName()
	}
	if s := m.Msi(); s != nil {
		msi.Installed, msi.Version = true, s.Version
		if m.Dev == nil {
			msi.Bytes = fsutil.DirSize(m.Layout.MsiEnv())
			msi.UpdateAvailable = NeedsUpdate(s.Version, m.BundledVersion())
		}
	}
	ref := Info{ID: IDRef, Kind: "reference", Name: "msidataset 参考资源", NameEn: "msidataset reference pack", Supported: true, Busy: busy[IDRef], Path: m.Layout.Reference()}
	if s := m.Ref(); s != nil {
		ref.Installed, ref.Version, ref.Path = true, s.Version, s.Root
		ref.Resources = &Resources{Negative: true, Positive: s.Positive}
		ref.Bytes = fsutil.DirSize(s.Root)
	}
	return []Info{msi, ref}
}

// Busy reports whether any tool job runs.
func (m *Manager) Busy() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.jobs) > 0
}

// reporter emits tool:progress for one tool.
type reporter struct {
	m  *Manager
	id string
}

func (r reporter) progress(phase string, fraction float64) {
	r.m.Emitter.Emit(events.ToolProgress, events.ToolProgressPayload{ToolID: r.id, Phase: phase, Fraction: fraction})
}

// Install starts installing id in the background and returns immediately.
func (m *Manager) Install(id string) error {
	var run func(ctx context.Context, r reporter) error
	switch id {
	case IDMsi:
		if !fsutil.Exists(m.bundledLock()) {
			return apperr.Msg("暂不支持此系统：没有这个平台的环境锁定文件。")
		}
		run = m.installMsi
	case IDRef:
		run = m.installRef
	default:
		return apperr.Msg(fmt.Sprintf("未知工具 %q。", id))
	}
	m.mu.Lock()
	if _, ok := m.jobs[id]; ok {
		m.mu.Unlock()
		return apperr.Msg("这个工具正在安装。")
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.jobs[id] = cancel
	m.mu.Unlock()

	go func() {
		err := run(ctx, reporter{m, id})
		cancelled := ctx.Err() != nil
		m.mu.Lock()
		delete(m.jobs, id)
		m.mu.Unlock()
		cancel()
		payload := events.ToolDonePayload{ToolID: id, OK: err == nil}
		if err != nil {
			if cancelled || errors.Is(err, context.Canceled) {
				payload.Error = "安装已取消。"
			} else {
				payload.Error = err.Error() // JSON {message, detail}
			}
		}
		m.Emitter.Emit(events.ToolDone, payload)
	}()
	return nil
}

// Cancel stops the install of id ("" = all tool jobs).
func (m *Manager) Cancel(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id == "" {
		for _, c := range m.jobs {
			c()
		}
		return nil
	}
	c, ok := m.jobs[id]
	if !ok {
		return apperr.Msg("没有正在进行的安装。")
	}
	c()
	return nil
}

// Uninstall removes a tool. Projects are not touched.
func (m *Manager) Uninstall(id string) error {
	m.mu.Lock()
	_, busy := m.jobs[id]
	m.mu.Unlock()
	if busy {
		return apperr.Msg("这个工具正在安装，请先取消。")
	}
	switch id {
	case IDMsi:
		for _, d := range []string{m.Layout.MsiEnv(), m.Layout.MsiToolDir()} {
			if err := os.RemoveAll(d); err != nil {
				return apperr.New("卸载失败，可能有文件正被占用。", err)
			}
		}
	case IDRef:
		s := m.Ref()
		_ = os.Remove(m.refStateFile())
		if s != nil {
			// reference/<ver>/msidataset-reference-<ver> -> remove reference/<ver>
			if err := os.RemoveAll(filepath.Dir(s.Root)); err != nil {
				return apperr.New("卸载失败，可能有文件正被占用。", err)
			}
		}
	default:
		return apperr.Msg(fmt.Sprintf("未知工具 %q。", id))
	}
	return nil
}

// BundledVersion is the "version:" of the bundled tools/msidataset/tool.yaml ("" if unreadable).
func (m *Manager) BundledVersion() string {
	b, err := os.ReadFile(filepath.Join(m.Bundled, "msidataset", "tool.yaml"))
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(b), "\n") {
		if v, ok := strings.CutPrefix(strings.TrimRight(line, "\r"), "version:"); ok {
			return strings.TrimSpace(strings.SplitN(v, "#", 2)[0])
		}
	}
	return ""
}

// NeedsUpdate reports whether an installed version ("msidataset 0.2.1.9000") is not the bundled one.
func NeedsUpdate(installed, bundled string) bool {
	if bundled == "" || installed == "" {
		return false
	}
	return strings.TrimSpace(strings.TrimPrefix(installed, "msidataset")) != bundled
}
