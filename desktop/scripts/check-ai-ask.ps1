param([string]$NativeExe)
# @ai：タスクから新しいスレッドで依頼する（改善の依頼 L15）の検証。実運用のタスクには触れず、実際の @ai にも送らない（隔離した保存フォルダー・通信の代わりの応答）。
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
 node (Join-Path $PSScriptRoot 'check-ai-ask.cjs') $root
 if($LASTEXITCODE){throw "@ai の新しいスレッドでの依頼の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
