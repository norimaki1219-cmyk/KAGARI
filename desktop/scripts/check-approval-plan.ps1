param([switch]$Worker)
# Issue #75。検証用の CLI と保存先だけを使う。実際の AI・画面・通知は起動しない。
$ErrorActionPreference='Stop'
if(!$Worker){
 node (Join-Path $PSScriptRoot 'check-approval-plan.cjs')
 if($LASTEXITCODE){throw 'コマンド計画の検証に失敗しました'}
 return
}

# ask.rs と同じ読み方で、製品の承認処理を Windows PowerShell 5.1 上で動かす。
$dir=(Get-Location).ProviderPath
if((Split-Path $dir -Leaf) -notlike 'kg-plan-*' -or !(Test-Path -LiteralPath "$dir/case.json")){
 throw '検証用の作業フォルダーが見つかりません。'
}
$utf=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=$utf
$diag=Join-Path $dir 'diagnostic.txt'
$flags=@()
$packet=@{type='user';message=@{role='user';content='test'}}
$env:KAGARI_EDIT='0'
$env:KAGARI_EXE=(Get-Command node.exe).Source
$env:KAGARI_CLI=Join-Path $dir 'fake-cli.cmd'
$env:KAGARI_TEST_CLI=Join-Path $PSScriptRoot 'check-approval-plan.cjs'
[IO.File]::WriteAllText($env:KAGARI_CLI,'@"%KAGARI_EXE%" "%KAGARI_TEST_CLI%" --cli',[Text.Encoding]::ASCII)
Copy-Item "$PSScriptRoot/../../src/approval_context.ps1" "$dir/approval-context.ps1"
function Notify-Task($title,$suffix){}
try{
 . ([scriptblock]::Create([IO.File]::ReadAllText("$PSScriptRoot/../../src/claude_approval.ps1")))
 if($code -ne 0 -or $result.result -cne 'ok'){throw "CLI の結果が不正です。$code"}
 "ok $($planKeys.Count)"
}catch{
 [Console]::Error.WriteLine($_.Exception.Message)
 if(Test-Path $diag){[Console]::Error.WriteLine([IO.File]::ReadAllText($diag))}
 exit 1
}
