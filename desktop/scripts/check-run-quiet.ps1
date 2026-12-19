param([string]$NativeExe)
# 実行中のまま長く記録が増えない回の案内の検証。画面だけを組み立て、架空のデータで画面なしの Chrome に開く（KAGARI の EXE は使わない。開いたままでも回せる）。
# 台本（check-run-quiet.mjs）だけがあり、check-all.ps1 から回されていなかったので入口を足した（2026-12-19）。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-run-quiet.mjs')
if($LASTEXITCODE){throw '記録が増えない回の案内の検証に失敗'}
