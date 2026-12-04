// Package devmode lets developers run the real msidataset pipeline with an
// R installation they already have, instead of the micromamba environment
// the release build installs. It is switched on by environment variables only
// and is meant for Windows development builds (2026-12-03 decision):
//
//	MSI2FUNCTION_RSCRIPT    absolute path to Rscript(.exe)          (required, turns dev mode on)
//	MSI2FUNCTION_R_LIBS     library with patched msidataset 0.2.1.9000, put first on .libPaths()
//	MSI2FUNCTION_RUN_STAGE  path to tools/msidataset/run_stage.R    (default: <bundled tools>/msidataset/run_stage.R)
//	MSI2FUNCTION_REF_ROOT   reference root to treat as installed    (optional; a stub directory is fine for s1–s3)
//
// With dev mode on, the "msi" tool shows as installed (version "… (local R)"),
// and the "ref" tool shows as installed when MSI2FUNCTION_REF_ROOT is set.
package devmode

import (
	"os"
	"path/filepath"
)

const (
	EnvRscript  = "MSI2FUNCTION_RSCRIPT"
	EnvRLibs    = "MSI2FUNCTION_R_LIBS"
	EnvRunStage = "MSI2FUNCTION_RUN_STAGE"
	EnvRefRoot  = "MSI2FUNCTION_REF_ROOT"

	// ToolVersion is what the Tools page and config.json report in dev mode.
	ToolVersion = "msidataset 0.2.1.9000 (local R)"
	// RefVersion is reported for a dev reference root.
	RefVersion = "dev"
)

// Dev holds the dev-mode settings. A nil *Dev means dev mode is off.
type Dev struct {
	Rscript  string
	RLibs    string
	RunStage string
	RefRoot  string
}

// FromEnv reads the environment. bundledTools is the read-only tools/ tree
// used when MSI2FUNCTION_RUN_STAGE is not set.
func FromEnv(bundledTools string) *Dev {
	r := os.Getenv(EnvRscript)
	if r == "" {
		return nil
	}
	d := &Dev{
		Rscript:  r,
		RLibs:    os.Getenv(EnvRLibs),
		RunStage: os.Getenv(EnvRunStage),
		RefRoot:  os.Getenv(EnvRefRoot),
	}
	if d.RunStage == "" {
		d.RunStage = filepath.Join(bundledTools, "msidataset", "run_stage.R")
	}
	return d
}

// Command returns the child command: Rscript run_stage.R --config … --outdir …
// plus the environment it needs. It matches runner.CommandFunc's result.
func (d *Dev) Command(refRoot, configPath, outDir string) (string, []string, []string) {
	args := []string{d.RunStage, "--config", configPath, "--outdir", outDir}
	env := []string{
		"MSIDATASET_REFERENCE_ROOT=" + refRoot,
		"LANG=en_US.UTF-8",
		"LC_ALL=en_US.UTF-8",
	}
	if d.RLibs != "" {
		env = append(env, "R_LIBS="+d.RLibs)
	}
	return d.Rscript, args, env
}
