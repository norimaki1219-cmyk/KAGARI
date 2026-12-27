param([string]$NativeExe)
# AIニュースからの改善アイデアの検証。実際の記事には触れず、AI も動かさない（隔離した保存フォルダー・架空の記事と答え）。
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
 node (Join-Path $PSScriptRoot 'check-news-ideas.cjs') $root
 if($LASTEXITCODE){throw "AIニュースからの改善アイデアの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
