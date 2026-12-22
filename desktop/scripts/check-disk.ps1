param([string]$NativeExe)
# ホームの「C ドライブの空き」の検証。実際のドライブは見ない・消さない（隔離した保存フォルダーの disk-fixture だけを使う）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
try{
 node (Join-Path $PSScriptRoot 'check-disk.cjs') $root
 if($LASTEXITCODE){throw "C ドライブの空きの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
