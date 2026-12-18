param([string]$NativeExe)
# 一覧の「あなたの回答待ち」の検証。画面だけを組み立て、架空の6件で画面なしの Chrome に開く（KAGARI の EXE は使わない。開いたままでも回せる）。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-waiting-answer.mjs')
if($LASTEXITCODE){throw 'あなたの回答待ちの表示の検証に失敗'}
