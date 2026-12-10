# Smoke test of the test data (demo_data): runs demo_data_neg and demo_data_pos through
# steps 01-06 in the app's runner and compares every step with <folder>\expected\summary.json.
# A mismatch names the data set and the step. About 10 minutes on the development PC.
#
#   .\scripts\demo_smoke.ps1            # both
#   .\scripts\demo_smoke.ps1 -Sets pos  # one
param([string]$Sets = 'neg,pos')
& (Join-Path $PSScriptRoot 'dev_windows.ps1') -Mode smoke -Sets $Sets
exit $LASTEXITCODE
