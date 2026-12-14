param([string]$NativeExe)
# 返信の欄の「依頼先の AI・モデル・エフォート」と推奨の検証。隔離した保存フォルダーと、検証用の Codex の控えを使う。
# 実際の Codex・Claude Code は起動しない（送信はしない）。実際の Codex の設定（%USERPROFILE%\.codex）は読まない。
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
 node (Join-Path $PSScriptRoot 'check-choices.cjs') $root
 if($LASTEXITCODE){throw "依頼先の選択の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
