param([string]$NativeExe)
# AIニュースの新着・ピン留めの検証。実際の記事（news.json）には触れない（隔離した保存フォルダー・架空の記事）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
foreach($file in 'kagari_core.dll','KAGARI.Feeds.exe'){Copy-Item (Join-Path $repo $file) $bin}
try{
 node (Join-Path $PSScriptRoot 'check-news.cjs') $root
 if($LASTEXITCODE){throw "AIニュースの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
