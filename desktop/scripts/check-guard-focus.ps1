param([string]$NativeExe)
# SHIRANUI の検知の見せ方（確認する・記録のみ・すべて）の検証。実運用のタスク・実際の SHIRANUI の記録には触れない（隔離した保存フォルダー・検証用の検知記録）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
foreach($dir in 'project','shiranui'){$null=New-Item -ItemType Directory "$root/$dir"}
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
# 監視サービスの状態を読む補助（読むだけ）
foreach($file in 'kagari_core.dll','KAGARI.Feeds.exe'){Copy-Item (Join-Path $repo $file) $bin}
try{
 node (Join-Path $PSScriptRoot 'check-guard-focus.cjs') $root
 if($LASTEXITCODE){throw "検知の見せ方の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}