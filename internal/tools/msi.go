package tools

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"msi2function/internal/apperr"
	"msi2function/internal/fsutil"
	"msi2function/internal/proc"
)

// condarc keeps micromamba away from the user's own conda configuration.
const condarc = `channels:
  - conda-forge
  - bioconda
channel_priority: strict
auto_activate_base: false
`

// installMsi: copy tools/msidataset into the data root, create the env from
// the platform lock file, R CMD INSTALL the vendored tarballs, then a
// smoke test (guide §7.1–7.3).
func (m *Manager) installMsi(ctx context.Context, r reporter) (err error) {
	if !fsutil.Exists(m.Micromamba) {
		return apperr.New("找不到内置的 micromamba，安装包可能不完整。", fmt.Errorf("missing %s", m.Micromamba))
	}
	// Cardinal and its dependencies are compiled from source on osx-arm64
	// (no conda build), which needs the macOS SDK from the Xcode Command Line
	// Tools. Check first so the user gets a clear message instead of a
	// compiler error 10 minutes in (Mac test 2026-12-08).
	sdk := ""
	if runtime.GOOS == "darwin" {
		s, err := macSDK(ctx)
		if err != nil {
			return apperr.New("需要先安装 Xcode 命令行工具：打开「终端」运行 xcode-select --install，装好后再点安装。", err)
		}
		sdk = s
	}
	toolDir := m.Layout.MsiToolDir()
	env := m.Layout.MsiEnv()
	if err := m.Layout.Ensure(); err != nil {
		return apperr.New("无法创建数据目录。", err)
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(env) // never leave a half-built env behind
			_ = os.Remove(filepath.Join(toolDir, "installed.json"))
		}
	}()

	// 1. Fresh copy of the bundled tool folder (run_stage.R, locks, vendor).
	r.progress(PhaseDownload, 0)
	_ = os.RemoveAll(toolDir)
	if err := copyTree(filepath.Join(m.Bundled, "msidataset"), toolDir); err != nil {
		return apperr.New("复制工具文件失败。", err)
	}
	if err := fsutil.WriteFileAtomic(m.Layout.Condarc(), []byte(condarc)); err != nil {
		return apperr.New("无法写入 micromamba 配置。", err)
	}
	logPath := filepath.Join(toolDir, "install.log")
	lock := filepath.Join(toolDir, "locks", filepath.Base(m.bundledLock()))

	// 2. Environment from the lock file only.
	_ = os.RemoveAll(env)
	r.progress(PhaseDownload, -1)
	if _, err := m.mamba(ctx, logPath, "create", "-y", "-p", env, "-f", lock); err != nil {
		return apperr.New("创建分析环境失败，请检查网络后重试；详细原因见安装日志。", err)
	}

	// 3. Cardinal from Bioconductor source where conda has no build
	// (osx-arm64: no CardinalIO on bioconda). No-op when already installed.
	r.progress(PhaseExtract, -1)
	if _, err := m.mambaEnv(ctx, logPath, sdkEnv(sdk), "run", "-p", env, "Rscript", filepath.Join(toolDir, "install_cardinal.R")); err != nil {
		return apperr.New("安装 Cardinal 失败，请检查网络后重试；详细原因见安装日志。", err)
	}

	// 4. massdataset first, then msidataset (dependency order).
	tarballs, err := vendorTarballs(filepath.Join(toolDir, "vendor"))
	if err != nil {
		return apperr.New("工具包里缺少 R 源码包。", err)
	}
	args := append([]string{"run", "-p", env, "R", "CMD", "INSTALL", "--no-test-load"}, tarballs...)
	if _, err := m.mambaEnv(ctx, logPath, sdkEnv(sdk), args...); err != nil {
		return apperr.New("安装 msidataset R 包失败，详细原因见安装日志。", err)
	}

	// 5. Smoke test. TODO: run example/ to generate_pseudo_ms2 (guide M2).
	r.progress(PhaseTrial, -1)
	out, err := m.mamba(ctx, logPath, "run", "-p", env, "Rscript", "-e",
		`suppressPackageStartupMessages(library(msidataset)); cat("MSIDATASET_VERSION", as.character(packageVersion("msidataset")), "\n")`)
	if err != nil {
		return apperr.New("分析环境试运行失败，详细原因见安装日志。", err)
	}
	version := "msidataset"
	if i := strings.Index(out, "MSIDATASET_VERSION "); i >= 0 {
		version = "msidataset " + strings.TrimSpace(strings.SplitN(out[i+len("MSIDATASET_VERSION "):], "\n", 2)[0])
	}
	r.progress(PhaseTrial, 1)
	return fsutil.WriteJSON(filepath.Join(toolDir, "installed.json"), MsiState{
		Version: version, Lock: filepath.Base(lock), InstalledAt: time.Now().UTC().Format(time.RFC3339),
	})
}

// vendorTarballs returns vendor/*.tar.gz with massdataset before msidataset.
func vendorTarballs(dir string) ([]string, error) {
	matches, err := filepath.Glob(filepath.Join(dir, "*.tar.gz"))
	if err != nil {
		return nil, err
	}
	if len(matches) == 0 {
		return nil, fmt.Errorf("no *.tar.gz in %s", dir)
	}
	rank := func(p string) int {
		switch b := filepath.Base(p); {
		case strings.HasPrefix(b, "massdataset_"):
			return 0
		case strings.HasPrefix(b, "msidataset_"):
			return 2
		}
		return 1
	}
	sort.SliceStable(matches, func(i, j int) bool { return rank(matches[i]) < rank(matches[j]) })
	return matches, nil
}

// mamba runs micromamba with our root prefix, appends output to logPath and
// returns stdout+stderr. Cancelling ctx stops the whole process tree.
// macSDK returns the macOS SDK path of the Xcode Command Line Tools.
func macSDK(ctx context.Context) (string, error) {
	out, err := exec.CommandContext(ctx, "/usr/bin/xcrun", "--show-sdk-path").Output()
	if err != nil {
		return "", fmt.Errorf("xcrun --show-sdk-path: %w", err)
	}
	p := strings.TrimSpace(string(out))
	if p == "" || !fsutil.Exists(p) {
		return "", fmt.Errorf("xcrun --show-sdk-path gave %q", p)
	}
	return p, nil
}

// sdkEnv points conda's clang at the macOS SDK ("" = nothing to add).
func sdkEnv(sdk string) []string {
	if sdk == "" {
		return nil
	}
	return []string{"SDKROOT=" + sdk, "CONDA_BUILD_SYSROOT=" + sdk}
}

func (m *Manager) mamba(ctx context.Context, logPath string, args ...string) (string, error) {
	return m.mambaEnv(ctx, logPath, nil, args...)
}

// mambaEnv runs micromamba with extra environment variables.
func (m *Manager) mambaEnv(ctx context.Context, logPath string, extra []string, args ...string) (string, error) {
	logf, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return "", err
	}
	defer logf.Close()
	fmt.Fprintf(logf, "\n$ micromamba %s\n", strings.Join(args, " "))
	var buf bytes.Buffer
	w := io.MultiWriter(logf, &buf)
	cmd := exec.Command(m.Micromamba, args...)
	cmd.Env = append(os.Environ(), m.Layout.MambaEnv()...)
	cmd.Env = append(cmd.Env, "LANG=en_US.UTF-8", "LC_ALL=en_US.UTF-8")
	cmd.Env = append(cmd.Env, extra...)
	cmd.Stdout, cmd.Stderr = w, w
	p, err := proc.Start(cmd)
	if err != nil {
		return "", err
	}
	stopWatch := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			p.Stop()
		case <-stopWatch:
		}
	}()
	code, _ := p.Wait()
	close(stopWatch)
	if ctx.Err() != nil {
		return buf.String(), ctx.Err()
	}
	if code != 0 {
		return buf.String(), fmt.Errorf("micromamba %s exited with %d: %s", args[0], code, tail(buf.String(), 1500))
	}
	return buf.String(), nil
}

func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return "…" + s[len(s)-n:]
}

// copyTree copies a directory of regular files (no symlinks).
func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		switch {
		case d.IsDir():
			return os.MkdirAll(target, 0o755)
		case d.Type().IsRegular():
			in, err := os.Open(p)
			if err != nil {
				return err
			}
			defer in.Close()
			info, _ := d.Info()
			mode := os.FileMode(0o644)
			if info != nil {
				mode = info.Mode().Perm() | 0o200
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, in); err != nil {
				out.Close()
				return err
			}
			return out.Close()
		}
		return nil
	})
}
