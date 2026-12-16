param([string]$NativeExe)
# コマンドの承認に新版から答える検証（改善の依頼 L16・Issue #29）。隔離した保存フォルダーと架空の履歴を使う。
# 実際の Codex・Claude Code は起動しない（承認の口は、この検証の node が開く）。実運用のタスクには触れない。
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
 node (Join-Path $PSScriptRoot 'check-approval.cjs') $root
 if($LASTEXITCODE){throw "コマンドの承認の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
