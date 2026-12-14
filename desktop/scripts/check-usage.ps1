param([string]$NativeExe)
# AI 使用状況（ホーム）と、使用枠からの改善提案の検証（改善の依頼 L02）。
# 実運用の記録には触れない（隔離した保存フォルダー。Codex・Claude Code の記録の場所も検証用のフォルダーに向ける）。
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
# KAGARI 自身のソースの目印（改善提案のタスクは、この3つがある場所のプロジェクトに作る）
$null=New-Item -ItemType Directory "$root/src"
foreach($mark in 'src/ask.rs','ui.rc','Cargo.toml'){[IO.File]::WriteAllText("$root/$mark",'')}
try{
 node (Join-Path $PSScriptRoot 'check-usage.cjs') $root
 if($LASTEXITCODE){throw "AI 使用状況の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
