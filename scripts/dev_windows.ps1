# Windows development build of MSI2Function (2026-12-03).
# Runs the real msidataset pipeline with a local R instead of micromamba.
#
#   .\scripts\dev_windows.ps1 -Mode seed    # create the example project in the dev data root
#   .\scripts\dev_windows.ps1 -Mode dev     # wails dev (window + http://localhost:34115 in a browser)
#   .\scripts\dev_windows.ps1 -Mode build   # wails build -> build\bin\MSI2Function.exe
#   .\scripts\dev_windows.ps1 -Mode run     # start the built exe with the dev environment
#
# Adjust the four paths below for another machine.
param([ValidateSet('seed', 'dev', 'build', 'run')][string]$Mode = 'dev')

$Repo     = Split-Path -Parent $PSScriptRoot
$DevRoot  = 'D:\MSI2Function_dev'
$Rscript  = 'D:\APPs\R-4.5.2\bin\Rscript.exe'
$GoBin    = if ($env:MSI2FUNCTION_GO_BIN) { $env:MSI2FUNCTION_GO_BIN } else { 'D:\MSI2Function_dev\toolchain\go\bin;D:\MSI2Function_dev\toolchain\bin' }   # Go 1.26.11 + wails v2.17.1

$env:MSI2FUNCTION_DATA_ROOT = Join-Path $DevRoot 'root'
$env:MSI2FUNCTION_RSCRIPT   = $Rscript
$env:MSI2FUNCTION_R_LIBS    = Join-Path $DevRoot 'Rlib'               # patched msidataset 0.2.1.9001 + massdataset 0.99.3
$env:MSI2FUNCTION_RUN_STAGE = Join-Path $Repo 'tools\msidataset\run_stage.R'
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

function Seed {
    $p = Join-Path $env:MSI2FUNCTION_DATA_ROOT 'projects\example'
    $d = Join-Path $p 'data'
    New-Item -ItemType Directory -Force $d | Out-Null
    New-Item -ItemType Directory -Force (Join-Path $env:MSI2FUNCTION_REF_ROOT 'vector_library'), (Join-Path $env:MSI2FUNCTION_REF_ROOT 'pathways') | Out-Null
    $ex = Join-Path $Repo 'tools\msidataset\example'
    Copy-Item (Join-Path $ex 'pixels.csv'), (Join-Path $ex 'mz.tsv'), (Join-Path $ex 'labels.tsv') $d -Force
    $bytes = (Get-ChildItem (Join-Path $d 'pixels.csv')).Length
    $project = @"
{
  "id": "example", "name": "Example (synthetic kidney)", "desc": "Synthetic 80 x 60 pixel table shipped with tools/msidataset/example",
  "created": "$((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))",
  "data": {"format": "csv", "files": ["data/pixels.csv"], "bytes": $bytes, "mzFile": "data/mz.tsv"},
  "labels": {"file": "data/labels.tsv", "regions": [{"name": "cortex", "pixels": 2340}, {"name": "medulla", "pixels": 2347}, {"name": "VESSEL", "pixels": 113}]},
  "params": {"s2": {"reference": "cortex", "comparison": "medulla", "exclude": ["VESSEL"]}, "s4": {"ionMode": "negative", "workers": 1}},
  "steps": {}, "plan": ["s1", "s2", "s3", "s4", "s5", "s6"]
}
"@
    [IO.File]::WriteAllText((Join-Path $p 'project.json'), $project, (New-Object Text.UTF8Encoding $false))
    Write-Host "Seeded $p"
}

Set-Location $Repo
switch ($Mode) {
    'seed'  { Seed }
    'dev'   { wails dev }
    'build' { wails build -platform windows/amd64 -clean }
    # newest build\bin\MSI2Function*.exe (a running copy cannot be overwritten, so a new build may get another name)
    'run'   { & (Get-ChildItem (Join-Path $Repo 'build\bin\MSI2Function*.exe') | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName }
}
