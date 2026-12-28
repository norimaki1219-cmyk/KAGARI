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
# この回だけの一時フォルダーを作り、その中で回す（各検証の kg-* はこの中にできる）。
# 後片付けで止める・消すのは、この中の物だけ。同じ時に回しているほかの検証（ほかのセッション）と、ふだんの KAGARI には触れない（2026-12-19）。
# 置き場所は %LOCALAPPDATA%\Temp（Windows の入っているドライブ）。%TEMP% を遅いドライブへ移したPCで、そのドライブが詰まると
# 画面が出るまで1分近くかかり、不具合と見分けられなかったため（2026-12-28）。そこに作れないときだけ %TEMP% を使う。
$temp=$env:TEMP; $tmp=$env:TMP
$places=[string[]]@($(if($env:LOCALAPPDATA){Join-Path $env:LOCALAPPDATA 'Temp'}),$temp | Where-Object { $_ })
$run=$null
foreach($place in $places){
 if(!(Test-Path -LiteralPath $place -PathType Container)){continue}
 $made=Join-Path $place ('kgrun-'+[guid]::NewGuid().ToString('N').Substring(0,8))
 try{ $null=New-Item -ItemType Directory $made -ErrorAction Stop; $run=$made; break }catch{ "注意：$place に検証用のフォルダーを作れません：$($_.Exception.Message)" }
}
if(!$run){throw "検証用のフォルダーを作れる場所がありません：$($places -join '・')"}
"検証の置き場所：$run"
# 通知の起動先（kagari-task）は、検証の中の送信が検証用の EXE に書き換える。終わったら元に戻す。
# 元の値は、検証用でない値を見たときに控える（控えは回をまたいで共有する。重なって回しても、最後に終わった回が元へ戻せる）。
# 控えの場所は %TEMP% のまま変えない（置き場所を変える前の版を回しているほかのセッションとも共有するため）。
$key=if($env:KAGARI_CHECK_PROTOCOL_KEY){$env:KAGARI_CHECK_PROTOCOL_KEY}else{'HKCU:\Software\Classes\kagari-task\shell\open\command'}
$memo=Join-Path $temp ('kagari-check-protocol-'+($key -replace '[^A-Za-z0-9]','_')+'.txt')
function Get-Launch{ $item=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue; if($item){ $item.'(default)' } }
function Test-CheckLaunch([string]$value){ $value -match '\\kg(run)?-[0-9a-f]{8}\\' }
$before=Get-Launch
if($before -and !(Test-CheckLaunch $before)){ [IO.File]::WriteAllText($memo,$before,[Text.UTF8Encoding]::new($false)) }
try{
 $env:TEMP=$run; $env:TMP=$run
 foreach($check in $all){
  & (Join-Path $PSScriptRoot "$check.ps1") | Where-Object { $_ -notmatch '^検証データ ' }
 }
}finally{
 $env:TEMP=$temp; $env:TMP=$tmp
 # この回のフォルダーから起動した物が残っていたら止める（返信の検証は通知から起動し直すことがある）。
 Start-Sleep -Seconds 2
 $prefix=$run+'\'
 Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue; $_.WaitForExit(10000) | Out-Null }
 Remove-Item -LiteralPath $run -Recurse -Force -ErrorAction SilentlyContinue
 # 起動先が、この回の EXE か、もう無い検証用の EXE を指していたら、控えた元の値に戻す（ほかの回が動かしている EXE を指しているときは触らない）。
 $now=Get-Launch
 if($now -and (Test-CheckLaunch $now)){
  $exe=if($now -match '^"([^"]+)"'){$Matches[1]}else{''}
  if(!$exe -or $exe.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or !(Test-Path -LiteralPath $exe)){
   if(Test-Path -LiteralPath $memo){ Set-ItemProperty -LiteralPath $key -Name '(default)' -Value ([IO.File]::ReadAllText($memo)) }
   else{ "注意：通知の起動先が検証用の EXE のままです（元の値の控えがありません）：$now" }
  }
 }
}
"検証 $($all.Count)本：すべて成功"
