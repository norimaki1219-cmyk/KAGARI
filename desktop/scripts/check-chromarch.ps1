param([string]$NativeExe)
# 左の欄の「CHROMARCH を起動」の検証。実運用のタスクには触れず、CHROMARCH も起動しない（隔離した保存フォルダー。開く操作は書き出すだけ）。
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
 node (Join-Path $PSScriptRoot 'check-chromarch.cjs') $root
 if($LASTEXITCODE){throw "CHROMARCH のショートカットの検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
