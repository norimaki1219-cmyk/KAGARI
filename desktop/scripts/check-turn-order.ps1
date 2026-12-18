param([string]$NativeExe)
# 会話履歴の並びの検証。画面だけを組み立て、架空の16回の会話で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 新しい会話が上に並び（番号は時系列のまま）、開いたときに送らなくても最新が見えることを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-turn-order.mjs')
if($LASTEXITCODE){throw '会話履歴の並びの検証に失敗'}
