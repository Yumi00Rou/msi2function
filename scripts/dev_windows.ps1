# Windows development build of MSI2Function (2026-12-03).
# Runs the real msidataset pipeline with a local R instead of micromamba.
#
#   .\scripts\dev_windows.ps1 -Mode dev     # wails dev (window + http://localhost:34115 in a browser)
#   .\scripts\dev_windows.ps1 -Mode build   # wails build -> build\bin\MSI2Function.exe
#   .\scripts\dev_windows.ps1 -Mode run     # start the built exe with the dev environment
#   .\scripts\dev_windows.ps1 -Mode smoke   # smoke test: demo_data_neg and _pos through steps 01-06 vs expected
# Adjust the four paths below for another machine.
# Test data: demo_data\ (see its README). Create an empty project and add an .imzML from
# demo_data_neg or demo_data_pos; Tools -> Load demo reads demo_data_tools.
param([ValidateSet('dev', 'build', 'run', 'smoke')][string]$Mode = 'dev', [string]$Sets = 'neg,pos')

$Repo     = Split-Path -Parent $PSScriptRoot
$DevRoot  = 'D:\MSI2Function_dev'
$Rscript  = 'D:\APPs\R-4.5.2\bin\Rscript.exe'
$GoBin    = if ($env:MSI2FUNCTION_GO_BIN) { $env:MSI2FUNCTION_GO_BIN } else { 'D:\MSI2Function_dev\toolchain\go\bin;D:\MSI2Function_dev\toolchain\bin' }   # Go 1.26.11 + wails v2.17.1

$env:MSI2FUNCTION_DATA_ROOT = Join-Path $DevRoot 'root'
$env:MSI2FUNCTION_RSCRIPT   = $Rscript
$env:MSI2FUNCTION_R_LIBS    = Join-Path $DevRoot 'Rlib'               # patched msidataset 0.2.1.9002 + massdataset 0.99.3
$env:MSI2FUNCTION_RUN_STAGE = Join-Path $Repo 'tools\msidataset\run_stage.R'
# Python with SimpleITK + numpy for step 02 H&E auto registration (tools\he\he_register.py)
$env:MSI2FUNCTION_PYTHON    = Join-Path $DevRoot 'pyenv\Scripts\python.exe'
# Real reference pack (docs/REFERENCE_PACK_ZH.md), newest first: 2026.12.1 adds positive mode.
# Without one, the empty stub (steps 01-03 only).
$RefCandidates = @(
    (Join-Path $DevRoot 'reference\2026.12.1\msidataset-reference-2026.12.1'),
    (Join-Path $DevRoot 'reference\2026.12\msidataset-reference-2026.12')
)
$RealRef = $RefCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$env:MSI2FUNCTION_REF_ROOT  = if ($RealRef) { $RealRef } else { Join-Path $DevRoot 'reference_stub' }
if ($GoBin) { $env:PATH = "$GoBin;$env:PATH" }
if (-not $env:GOPATH)     { $env:GOPATH     = Join-Path $DevRoot 'toolchain\gopath' }
if (-not $env:GOMODCACHE) { $env:GOMODCACHE = Join-Path $DevRoot 'toolchain\gopath\pkg\mod' }
if (-not $env:GOCACHE)    { $env:GOCACHE    = Join-Path $DevRoot 'toolchain\gocache' }

Set-Location $Repo
switch ($Mode) {
    'dev'   { wails dev }
    'build' { wails build -platform windows/amd64 -clean }
    # TestDemoSmoke (demo_test.go): a failure names the data set and the step
    'smoke' { $env:DEMO_SMOKE = $Sets; go test -run TestDemoSmoke -v -count=1 -timeout 60m .; exit $LASTEXITCODE }
    # newest build\bin\MSI2Function*.exe (a running copy cannot be overwritten, so a new build may get another name)
    'run'   { & (Get-ChildItem (Join-Path $Repo 'build\bin\MSI2Function*.exe') | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName }
}
