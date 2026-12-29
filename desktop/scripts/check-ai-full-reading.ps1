param([string]$NativeExe)
# @ai の長い発言の読みが、最後の主張の根拠まで出ることの検証。隔離した保存フォルダーと架空の発言を使い、通信はしない。
# 隔離の印（.isolated-ui-test）を置くので、KAGARI を開いたままでも回せる。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$store=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
$null=New-Item -ItemType File "$store/.isolated-ui-test"
Copy-Item $NativeExe "$bin/KAGARI.exe"
try{
 node (Join-Path $PSScriptRoot 'check-ai-full-reading.cjs') $root
 if($LASTEXITCODE){throw "@ai の長い読みの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
