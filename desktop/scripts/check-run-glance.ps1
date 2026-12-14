param([string]$NativeExe)
# AI が作業中かどうかの表示と自動の読み直しの検証（改善の依頼 L20・Issue #34）。隔離した保存フォルダーと架空の履歴を使う。
# 実際の Codex・Claude Code は起動しない（送信はしない）。実運用のタスクには触れない。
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
 node (Join-Path $PSScriptRoot 'check-run-glance.cjs') $root
 if($LASTEXITCODE){throw "AI が作業中かどうかの表示の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}