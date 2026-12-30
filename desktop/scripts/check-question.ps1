param([string]$NativeExe)
# 作業の途中で書かれた質問が、回答を待たずに利用者へ届くかの検証（2026-12-30 オーナー「kagariでの質問は届いていないので、届くようにしてください」）。
# 通知は偽物に差し替え、画面は架空のデータで画面なしの Chrome に開く（KAGARI の EXE・AI・実際の通知は使わない。開いたままでも回せる）。
$ErrorActionPreference='Stop'
$utf=[Text.UTF8Encoding]::new($false)
$dir=Join-Path ([IO.Path]::GetTempPath()) ('kg-question-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$null=New-Item -ItemType Directory $dir
$script:sent=@()
function Notify-Task($title,$suffix){$script:sent+=($title+$suffix)}
function Assert-Sent($want,$what){
 if(($script:sent -join ' / ') -cne ($want -join ' / ')){throw "$what：通知が違います（$($script:sent -join ' / ')）"}
 $script:sent=@()
}
try{
 . ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../src/run_progress.ps1'))))
 $table="| ID | 課題 | 決めること | 選択肢 |`n|---|---|---|---|`n| T1 | 設定 | 書き換えてよいか | おすすめ：書き換える<br>そのまま |"
 $ask="途中の報告です。`n`n$table"
 $path=Join-Path $dir 'question.txt'
 function Send-Codex($text){Save-CodexProgress ([pscustomobject]@{type='item.completed';item=[pscustomobject]@{type='agent_message';text=$text}})}
 function Send-Claude($text,$parent){Save-ClaudeProgress ([pscustomobject]@{type='assistant';parent_tool_use_id=$parent;message=[pscustomobject]@{content=@([pscustomobject]@{type='text';text=$text})}})}
 # 質問でないもの：報告・結果の表・コードの囲みの中の例・コマンドの出力・子の AI の発言
 Send-Codex '検証を続けます。'
 Send-Codex "| 項目 | 結果 |`n|---|---|`n| 試験 | 成功 |"
 Send-Codex ('例です。'+"`n"+'```'+"`n$table`n"+'```')
 Save-CodexProgress ([pscustomobject]@{type='item.completed';item=[pscustomobject]@{type='command_execution';exit_code=0;aggregated_output=$table}})
 Send-Claude $ask 'toolu_1'
 Assert-Sent @() '質問でないもの'
 if(Test-Path $path){throw '質問でないものを質問として残しました'}
 # 質問：書かれた時点で1回だけ知らせ、本文を残す
 Send-Codex $ask;Send-Codex $ask
 Assert-Sent @('AIから質問があります~question') '途中の質問'
 if([IO.File]::ReadAllText($path) -cne $ask){throw '質問の本文が違います'}
 # 終わり：同じ質問は知らせ直さない。違う質問・報告・エラーは知らせる
 Send-FinishNotice $true $ask;Assert-Sent @() '同じ質問で終わった'
 Send-FinishNotice $true $ask.Replace('T1','T2');Assert-Sent @('AIから質問があります~question') '違う質問で終わった'
 Send-FinishNotice $true '終えました。';Assert-Sent @('AIの回答が届きました') '報告で終わった'
 Send-FinishNotice $false $null;Assert-Sent @('AIへの依頼がエラーで終了しました') 'エラーで終わった'
 Remove-Item -LiteralPath $path
 Send-Claude $ask $null;Assert-Sent @('AIから質問があります~question') 'Claude の途中の質問'
}finally{Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue}
node (Join-Path $PSScriptRoot 'check-question.mjs')
if($LASTEXITCODE){throw '質問の表示の検証に失敗'}
