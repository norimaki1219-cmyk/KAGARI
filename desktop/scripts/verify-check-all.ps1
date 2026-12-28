# check-all.ps1 の後片付けの確かめ（本物の検証・KAGARI は使わない。数秒で終わる。KAGARI を開いたままでも、GitHub の上でも回せる）。
# 2026-12-19 に、同じ時に回していた2つのセッションが互いの検証用の物を消し、通知の起動先が検証用の EXE のまま残った。その動きを固定する。
#   1. 後片付けは、自分の回が作った物だけを止めて消す（ほかの回の kg-* のフォルダーと、そこから起動した物は残る）
#   2. 通知の起動先を、回す前の値に戻す
#   3. 検証が失敗しても、1・2 をする
#   4. 検証は %TEMP% ではなく %LOCALAPPDATA%\Temp の中で回す（2026-12-29。%TEMP% が遅いドライブにあるPCのため）。無いときは %TEMP% で回す
# 通知の起動先は、本物（kagari-task）ではなく、この確かめ用のキーを使う。
$ErrorActionPreference='Stop'
$bad=New-Object System.Collections.Generic.List[string]
$base=if($env:LOCALAPPDATA -and (Test-Path -LiteralPath "$env:LOCALAPPDATA\Temp")){"$env:LOCALAPPDATA\Temp"}else{$env:TEMP}   # この確かめ自身も、遅い TEMP を避ける
$lab=Join-Path $base ('kagari-verify-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$scripts=New-Item -ItemType Directory "$lab\desktop\scripts"
$other=Join-Path $base 'kg-0ther000'          # ほかの回の検証用フォルダーの役（名前は kg-*）
$key='HKCU:\Software\Classes\kagari-task-verify\shell\open\command'
# %TEMP% と %LOCALAPPDATA% を別々の場所にした環境の役（起動先の控えも $slow の中にできるので、$lab ごと消える）
$slow=New-Item -ItemType Directory "$lab\slow"
$local=New-Item -ItemType Directory "$lab\local"
$null=New-Item -ItemType Directory "$lab\local\Temp"
$bare=New-Item -ItemType Directory "$lab\bare"   # Temp の無い %LOCALAPPDATA% の役
$oldTemp=$env:TEMP; $oldTmp=$env:TMP; $oldLocal=$env:LOCALAPPDATA
$original='"C:\somewhere\KAGARI.exe" --open-task "%1"'
$oldKey=$env:KAGARI_CHECK_PROTOCOL_KEY
$sleeper=$null
try{
 Copy-Item (Join-Path $PSScriptRoot 'check-all.ps1') $scripts
 # 検証の役：自分の一時フォルダーに kg-* を作り、そこから起動した物を残し、通知の起動先をそこへ書き換える
 $fake=@'
param([string]$NativeExe)
$ErrorActionPreference='Stop'
$root=Join-Path $env:TEMP 'kg-5e1f0000'
$null=New-Item -ItemType Directory "$root\bin" -Force
Copy-Item "$env:SystemRoot\System32\cmd.exe" "$root\bin\KAGARI.exe"
$null=Start-Process "$root\bin\KAGARI.exe" -ArgumentList '/k' -WindowStyle Hidden -PassThru
Set-ItemProperty -LiteralPath $env:KAGARI_CHECK_PROTOCOL_KEY -Name '(default)' -Value ('"'+"$root\bin\KAGARI.exe"+'" --open-task "%1"')
[IO.File]::WriteAllText($env:VERIFY_SEEN,$root)
if($env:VERIFY_FAIL){throw 'わざと失敗'}
'PASS fake'
'@
 [IO.File]::WriteAllText("$scripts\check-fake.ps1",$fake,[Text.UTF8Encoding]::new($true))
 # ほかの回の役：kg-* のフォルダーと、そこから起動した物
 $null=New-Item -ItemType Directory "$other\bin" -Force
 Copy-Item "$env:SystemRoot\System32\cmd.exe" "$other\bin\KAGARI.exe"
 $sleeper=Start-Process "$other\bin\KAGARI.exe" -ArgumentList '/k' -WindowStyle Hidden -PassThru
 $null=New-Item -Path $key -Force
 $env:KAGARI_CHECK_PROTOCOL_KEY=$key
 $env:VERIFY_SEEN="$lab\seen.txt"
 $shell="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
 foreach($case in 'pass','fail','bare'){
  Set-ItemProperty -LiteralPath $key -Name '(default)' -Value $original
  $env:VERIFY_FAIL=if($case -eq 'fail'){'1'}else{''}
  $place=if($case -eq 'bare'){"$slow"}else{"$local\Temp"}
  try{
   $env:TEMP="$slow"; $env:TMP="$slow"; $env:LOCALAPPDATA=if($case -eq 'bare'){"$bare"}else{"$local"}
   $out=& $shell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "`$code=0; try{ & '$scripts\check-all.ps1' }catch{ 'THROWN'; `$code=1 }; 'TEMP='+`$env:TEMP+'|'+`$env:TMP; exit `$code"
   $code=$LASTEXITCODE; $global:LASTEXITCODE=0
  }finally{ $env:TEMP=$oldTemp; $env:TMP=$oldTmp; $env:LOCALAPPDATA=$oldLocal }
  $root=[IO.File]::ReadAllText($env:VERIFY_SEEN)
  if($case -ne 'fail'){ if($code -ne 0 -or ($out -notcontains '検証 1本：すべて成功')){ $bad.Add("$case：成功で終わらない（$code）$($out -join ' / ')") } }
  else{ if($code -eq 0){ $bad.Add("$case：失敗した検証があるのに成功で終わった") } }
  if($root -notlike "$place\kgrun-*\kg-5e1f0000"){ $bad.Add("$case：検証が、回ごとの一時フォルダー（$place）の外に作られた：$root") }
  if($out -notcontains "TEMP=$slow|$slow"){ $bad.Add("$case：終わったあと TEMP・TMP が元に戻っていない：$($out -join ' / ')") }
  if(Test-Path -LiteralPath (Split-Path $root)){ $bad.Add("$case：自分の回のフォルダーが残っている") }
  if(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) }){ $bad.Add("$case：自分の回から起動した物が残っている") }
  if(!(Test-Path -LiteralPath "$other\bin\KAGARI.exe")){ $bad.Add("$case：ほかの回のフォルダーを消した") }
  if($sleeper.HasExited){ $bad.Add("$case：ほかの回から起動した物を止めた") }
  $now=(Get-ItemProperty -LiteralPath $key).'(default)'
  if($now -ne $original){ $bad.Add("$case：通知の起動先が元に戻っていない：$now") }
 }
}finally{
 $env:KAGARI_CHECK_PROTOCOL_KEY=$oldKey; $env:VERIFY_SEEN=$null; $env:VERIFY_FAIL=$null
 if($sleeper -and !$sleeper.HasExited){ Stop-Process -Id $sleeper.Id -Force -ErrorAction SilentlyContinue; $sleeper.WaitForExit(10000) | Out-Null }
 Remove-Item -LiteralPath $other,$lab -Recurse -Force -ErrorAction SilentlyContinue
 Remove-Item -LiteralPath 'HKCU:\Software\Classes\kagari-task-verify' -Recurse -Force -ErrorAction SilentlyContinue
}
if($bad.Count){ $bad | ForEach-Object { "NG $_" }; throw "check-all.ps1 の後片付けの確かめに失敗（$($bad.Count)件）" }
'check-all.ps1 の後片付け：成功（遅い TEMP を避けた場所で回す・自分の回の物だけを片づける・通知の起動先を戻す・失敗しても片づける）'
