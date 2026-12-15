param([string]$NativeExe, [string]$WorkspaceExe, [string]$Shots)
# 返信の欄の並びと「再送」の検証。実運用のタスク・AI には触れない（隔離した保存フォルダー・検証用の codex.cmd）。-Shots を付けると画面の写しを残す。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(!$WorkspaceExe){$WorkspaceExe=Join-Path $repo 'KAGARI.Workspace.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
Copy-Item $WorkspaceExe "$bin/KAGARI.Workspace.exe"
foreach($file in 'kagari_core.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.Wpf.dll','WebView2Loader.dll','kagari.ico','assets'){Copy-Item (Join-Path $repo $file) $bin -Recurse}
@('@echo off','echo fixture>>"%LOCALAPPDATA%\calls"','echo fixture reply>"%KAGARI_RUN%\last.tmp"','exit /b 0') | Set-Content "$bin/codex.cmd" -Encoding ascii
try{
 node (Join-Path $PSScriptRoot 'check-resend.cjs') $root $Shots
 if($LASTEXITCODE){throw "返信の並びと再送の検証に失敗 $root"}
}finally{
 $suffix="\$([IO.Path]::GetFileName($root))\bin\KAGARI.Workspace.exe"
 Get-Process KAGARI.Workspace -ErrorAction SilentlyContinue | Where-Object {$_.Path -and $_.Path.EndsWith($suffix,[StringComparison]::OrdinalIgnoreCase)}|ForEach-Object{Stop-Process -Id $_.Id; $_.WaitForExit()}
 Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}