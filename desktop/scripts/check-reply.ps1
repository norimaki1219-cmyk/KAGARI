param([string]$NativeExe, [string]$WorkspaceExe)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(!$NativeExe){$NativeExe=Join-Path $repo 'desktop/src-tauri/target/release/KAGARI.exe'}
if(!$WorkspaceExe){$WorkspaceExe=Join-Path $repo 'KAGARI.Workspace.exe'}
if(Get-Process -Name 'KAGARI','KAGARI.Workspace' -ErrorAction SilentlyContinue){throw '検証前にKAGARIを閉じてください（単一起動）'}
$root=Join-Path $env:TEMP ('kg-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$bin=New-Item -ItemType Directory "$root/bin"
$proj=New-Item -ItemType Directory "$root/project"
$store=New-Item -ItemType Directory "$root/local/RustAIWorkspace" -Force
Copy-Item $NativeExe "$bin/KAGARI.exe"
Copy-Item $WorkspaceExe "$bin/KAGARI.Workspace.exe"
foreach($file in 'kagari_core.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.Wpf.dll','WebView2Loader.dll','kagari.ico','assets'){Copy-Item (Join-Path $repo $file) $bin -Recurse}
@('@echo off','echo fixture>>"%LOCALAPPDATA%\calls"','echo fixture reply>"%KAGARI_RUN%\last.tmp"','exit /b 0') | Set-Content "$bin/codex.cmd" -Encoding ascii
$period=New-Item -ItemType Directory "$store/cycle-plans/portfolio" -Force
[IO.File]::WriteAllText("$period/week.xml",'<plan>資料横断テスト</plan>')
[IO.File]::WriteAllText("$proj/specification.md",'仕様書の資料横断テスト')
$r=New-Object 'string[]' 22
$r[0]='T';$r[1]=$proj.FullName;$r[2]='計画｜検証';$r[3]='0';$r[4]='2';$r[8]='specification.md';$r[11]='0';$r[20]='1'*32
[IO.File]::WriteAllText("$store/workspace.tsv","V`t0`nP`t$proj`n"+($r -join "`t")+"`n",[Text.UTF8Encoding]::new($false))
foreach($n in 2..3){
 $child=$r.Clone();$child[20]=([string]$n)*32;$child[21]=$r[20]
 $child[2]=if($n -eq 2){'計画｜画像確認'}else{'チェック｜判定済み'}
 if($n -eq 2){$child[12]='341'}
 $child[4]=if($n -eq 2){'0'}else{'3'}
 [IO.File]::AppendAllText("$store/workspace.tsv",($child -join "`t")+"`n",[Text.UTF8Encoding]::new($false))
}
$run=New-Item -ItemType Directory "$store/history/341/001" -Force
$check=New-Item -ItemType Directory "$store/checks/$('2'*32)/002" -Force
foreach($dir in $run,$check){[IO.File]::WriteAllText("$dir/meta.txt",'Codex')}
[IO.File]::WriteAllText("$run/request.md",'画像の余白を確認')
[IO.File]::WriteAllText("$run/execution-plan.md",'寸法を照合')
[IO.File]::WriteAllText("$run/session-id.txt","session-fixture")
[IO.File]::WriteAllText("$run/partial.txt","AI　画像を出力しました`nコマンド終了（終了コード 0）　確認済み")
[IO.File]::WriteAllText("$run/reply.md","出力結果`n`n印刷用の余白は確かめていません。`n`nこのまま書き出してよいですか？")
[IO.File]::WriteAllText("$check/source-run.txt",'341/001')
[IO.File]::WriteAllText("$check/reply.md",'余白に差があります')
$older=New-Item -ItemType Directory "$store/history/341/000" -Force
[IO.File]::WriteAllText("$older/meta.txt",'Codex')
[IO.File]::WriteAllText("$older/session-id.txt",'previous-session')
[IO.File]::WriteAllText("$older/request.md",'設計案を点検')
[IO.File]::WriteAllText("$older/reply.md",'初稿を確認しました。')
try{
 node (Join-Path $PSScriptRoot 'check-reply.cjs') $root
 if($LASTEXITCODE){throw "返信検証に失敗 $root"}
}finally{
 $suffix="\$([IO.Path]::GetFileName($root))\bin\KAGARI.Workspace.exe"
 Get-Process KAGARI.Workspace -ErrorAction SilentlyContinue | Where-Object {$_.Path -and $_.Path.EndsWith($suffix,[StringComparison]::OrdinalIgnoreCase)}|ForEach-Object{Stop-Process -Id $_.Id; $_.WaitForExit()}

}
"検証データ $root"
