param([string]$NativeExe)
# @ai の入口の検証。実運用のタスク・ブラウザには触れない（隔離した保存フォルダー・開く先は書き出すだけ）。
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$proj=New-Item -ItemType Directory "$root/project"
$store=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
Copy-Item (Join-Path $repo 'kagari_core.dll') $bin
[IO.File]::WriteAllText("$store/workspace.tsv","V`t0`nP`t$proj`n",[Text.UTF8Encoding]::new($false))
node (Join-Path $PSScriptRoot 'check-ai.cjs') $root
if($LASTEXITCODE){throw "@ai の入口の検証に失敗 $root"}
"検証データ $root"
