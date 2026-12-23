param([string]$NativeExe)
# 会話履歴の題の検証。画面だけを組み立て、架空の5回の会話で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 閉じている会話にも、何の会話か（題）と結果の1行が見え、題を押すとその会話が開くことを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-turn-title.mjs')
if($LASTEXITCODE){throw '会話履歴の題の検証に失敗'}
