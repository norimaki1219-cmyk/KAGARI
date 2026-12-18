param([string]$NativeExe)
# 「次の作業依頼待ち」と状態の色の検証。画面だけを組み立て、架空の6件で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 未着手と分けて出る・絞り込める・状態ごとに色が違う・状態を選ぶ欄は4つのままであることを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-followup.mjs')
if($LASTEXITCODE){throw '次の作業依頼待ちと状態の色の検証に失敗'}