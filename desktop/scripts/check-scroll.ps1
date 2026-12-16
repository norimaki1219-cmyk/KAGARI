param([string]$NativeExe)
# タスク一覧のスクロール位置の検証。画面だけを組み立て、架空のデータで画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 選ぶ・状態を変える・詳細を広げて戻すで位置が変わらないこと、絞り込みを変えたら先頭から出ることを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-scroll.mjs')
if($LASTEXITCODE){throw 'タスク一覧のスクロール位置の検証に失敗'}
