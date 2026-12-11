param([string]$NativeExe)
# モデル培養の一覧（手元の設定 culture.json での差し替え）の検証。実際のモデルのフォルダー・アプリには触れない（隔離した保存フォルダー・検証用の記録）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$null=New-Item -ItemType Directory "$root/project"
$null=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
# 収集サービス（KAGARI.Feeds.exe）はわざと置かない。個体管理のアプリを起動しないため
try{
 node (Join-Path $PSScriptRoot 'check-culture.cjs') $root
 if($LASTEXITCODE){throw "モデル培養の検証に失敗 $root"}
}finally{Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue}
