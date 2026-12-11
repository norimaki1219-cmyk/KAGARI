param([string]$NativeExe)
# @ai とタスクのつながりの検証（改善点の整理 A4）。実運用のタスクには触れない（隔離した保存フォルダー）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
Copy-Item (Join-Path $repo 'kagari_core.dll') $bin
try{
 node (Join-Path $PSScriptRoot 'check-ai-links.cjs') $root
 if($LASTEXITCODE){throw "@ai とタスクのつながりの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
