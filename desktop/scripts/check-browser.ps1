param([string]$NativeExe)
# KAGARI の中のブラウザの検証。隔離した保存フォルダーと、この PC の中だけの見本ページを使う。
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
 node (Join-Path $PSScriptRoot 'check-browser.cjs') $root
 if($LASTEXITCODE){throw "KAGARI の中のブラウザの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
