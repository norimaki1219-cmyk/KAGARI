param([string]$NativeExe)
# 読み直しで開いた物・打っている文・見ている位置が消えないことの検証（改善の依頼 L10）。画面だけを組み立て、架空のタスク 40件で画面なしの Chrome に開く（KAGARI の EXE は使わない）。
# 履歴が届く前に開いた資料・返信欄の文字と打つ位置・スクロール、自動の読み直しのあとの一覧の位置と選択、削除の確認が読み直しで消えないことを確かめる。
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-keep-open.mjs')
if($LASTEXITCODE){throw '読み直しで消えないことの検証に失敗'}