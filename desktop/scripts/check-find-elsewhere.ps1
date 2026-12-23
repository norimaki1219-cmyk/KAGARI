param([string]$NativeExe)
# 検索の「ほかのプロジェクトの行き先」の検証。画面だけを組み立て、架空の3プロジェクト・7件で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 選んでいるプロジェクトの外の一致が件数つきで出る・押すと移る・戻ると元の検索に戻る・閉じた階層の中のプロジェクトも名前で探せることを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-find-elsewhere.mjs')
if($LASTEXITCODE){throw '検索の行き先の検証に失敗'}