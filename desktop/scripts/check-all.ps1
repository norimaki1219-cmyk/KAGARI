param([string[]]$Name,[switch]$List)
# 新版の画面の検証をまとめて回す（隔離した保存フォルダー。実運用のタスク・ブラウザ・通信には触れない）。
# KAGARI を閉じてから実行する。EXE を入れ替える前に、すべて PASS になることを確かめる。
# 回す検証は、このフォルダーの check-*.ps1 を名前順に拾う。検証を足すときはファイルを置くだけでよい
# （ここに名前や本数を書き足さない。並行する PR が同じ行でぶつかるのを避けるため。2026-12-19）。
#   -Name scroll,home   選んだ検証だけを回す（check- は付けても付けなくてもよい）
#   -List               回す検証の名前だけを出す（何も起動しない）
$ErrorActionPreference='Stop'
$all=[string[]]@(Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'check-*.ps1' | Where-Object { $_.Name -ne 'check-all.ps1' } | ForEach-Object { $_.BaseName })
[Array]::Sort($all,[StringComparer]::Ordinal)
if($Name){
 # powershell -File で渡すと「a,b」が1つの文字列で届くので、ここで分ける
 $want=[string[]]@($Name | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object { if($_ -like 'check-*'){$_}else{"check-$_"} })
 $unknown=@($want | Where-Object { $all -notcontains $_ })
 if($unknown){throw "検証が見つかりません：$($unknown -join '・')"}
 $all=[string[]]@($all | Where-Object { $want -contains $_ })
}
if(!$all){throw '回す検証がありません'}
if($List){$all; return}
foreach($check in $all){
 & (Join-Path $PSScriptRoot "$check.ps1") | Where-Object { $_ -notmatch '^検証データ ' }
}
# 検証用フォルダーから起動した物が残っていたら止める（返信の検証は通知から起動し直すことがある）。ふだんの KAGARI には触れない。
Start-Sleep -Seconds 2
$prefix=Join-Path $env:TEMP 'kg-'
Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.Id; $_.WaitForExit() }
Get-ChildItem $env:TEMP -Directory -Filter 'kg-*' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
"検証 $($all.Count)本：すべて成功"
