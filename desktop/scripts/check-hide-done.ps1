param([string]$NativeExe)
# タスク一覧が、初めは未完了だけを出すことの検証。画面だけを組み立て、架空の7件で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-hide-done.mjs')
if($LASTEXITCODE){throw '未完了だけの一覧の検証に失敗'}
