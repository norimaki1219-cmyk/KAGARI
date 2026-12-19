# 新版の画面の検証をまとめて回す（隔離した保存フォルダー。実運用のタスク・ブラウザ・通信には触れない）。
# KAGARI を閉じてから実行する。EXE を入れ替える前に、28本とも PASS になることを確かめる。
$ErrorActionPreference='Stop'
foreach($name in 'check-reply','check-home','check-ai','check-ai-links','check-ai-ask','check-proposals','check-guard','check-materials','check-project-tree','check-culture','check-choices','check-task-state','check-quick-add','check-task-edit','check-usage','check-run-brief','check-cad','check-pane-size','check-run-glance','check-next-step','check-next-fit','check-resend','check-scroll','check-turn-order','check-approval','check-followup','check-waiting-answer','check-news'){
 & (Join-Path $PSScriptRoot "$name.ps1") | Where-Object { $_ -notmatch '^検証データ ' }
}
# 検証用フォルダーから起動した物が残っていたら止める（返信の検証は通知から起動し直すことがある）。ふだんの KAGARI には触れない。
Start-Sleep -Seconds 2
$prefix=Join-Path $env:TEMP 'kg-'
Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.Id; $_.WaitForExit() }
Get-ChildItem $env:TEMP -Directory -Filter 'kg-*' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
'検証 28本：すべて成功'
