# Preserve visible messages and completed tool results in the request's own history.
function Save-ProgressText($label, [string]$value, [bool]$tool){
 if([string]::IsNullOrWhiteSpace($value)){$value='（出力なし）'}
 [IO.File]::AppendAllText((Join-Path $dir 'partial.txt'),($label+"　"+$value+[Environment]::NewLine),$utf)
 $line=($value.Substring(0,[Math]::Min(240,$value.Length)) -replace '\s+',' ').Trim()
 [IO.File]::WriteAllText((Join-Path $dir 'latest-event.txt'),((Get-Date -Format 'HH:mm:ss')+'　'+$label+'　'+$line),$utf)
 if($tool){
  [IO.File]::WriteAllText((Join-Path $dir 'last-tool.txt'),($label+"　"+$line),$utf)
 }
}
# Same table as next-step.js decisions(): the user can answer it from the task screen.
function Test-Question([string]$text){
 $fence=$false
 $lines=@(foreach($raw in ($text -split '\r?\n')){if($raw -match '^\s*(?:```|~~~)'){$fence=!$fence}elseif(!$fence){$raw}})
 for($i=0;$i+2 -lt $lines.Count;$i++){
  if($lines[$i] -notmatch '^\s*\|' -or $lines[$i+1] -notmatch '^\s*\|[\s:|-]+\|?\s*$' -or $lines[$i+2] -notmatch '^\s*\|'){continue}
  $head=@($lines[$i].Trim().Trim('|') -split '\|' | ForEach-Object {($_ -replace '\*\*|`','').Trim()})
  if(($head -match '^(?:決めること|決めていただ|決めてほしい|判断すること)') -and ($head -match '^(?:選択肢|候補)$')){return $true}
 }
 return $false
}
# The reply is written only when the run ends, so a question asked on the way is kept and announced here.
function Save-Question([string]$text){
 if(!(Test-Question $text)){return}
 $path=Join-Path $dir 'question.txt'
 if([IO.File]::Exists($path) -and [IO.File]::ReadAllText($path) -ceq $text){return}
 [IO.File]::WriteAllText($path,$text,$utf)
 Notify-Task 'AIから質問があります' '~question'
}
# The last message is also the reply. Do not announce the same question twice.
function Send-FinishNotice([bool]$ok,[string]$answer){
 if(!$ok){Notify-Task 'AIへの依頼がエラーで終了しました' '';return}
 if(!(Test-Question $answer)){Notify-Task 'AIの回答が届きました' '';return}
 $path=Join-Path $dir 'question.txt'
 if([IO.File]::Exists($path) -and [IO.File]::ReadAllText($path).Trim() -ceq $answer.Trim()){return}
 Notify-Task 'AIから質問があります' '~question'
}
function Save-CodexProgress($event){
 if($event.type -cne 'item.completed'){return}
 $item=$event.item
 switch($item.type){
  'agent_message' {Save-ProgressText 'AI' $item.text $false;Save-Question $item.text}
  'command_execution' {
   if($item.aggregated_output -match '(?im)^\s*(?:Failed to create unified exec process:\s*|windows sandbox failed:\s*)(registered Core launch requires an installed app|app runtime provisioning service is unavailable)'){
    $script:runnerFailure=$Matches[1]
   }elseif($item.exit_code -eq 0){$script:runnerFailure=$null}
   Save-ProgressText ("コマンド終了（終了コード "+$item.exit_code+"）") $item.aggregated_output $true
  }
  {$_ -in @('mcp_tool_call','file_change','web_search','collab_tool_call')} {
   Save-ProgressText $item.type ($item | ConvertTo-Json -Depth 32 -Compress) $true
  }
 }
}
function Save-ClaudeProgress($event){
 foreach($part in $event.message.content){
  if($event.type -ceq 'assistant' -and $part.type -ceq 'text'){
   Save-ProgressText 'AI' $part.text $false
   if(!$event.parent_tool_use_id){Save-Question $part.text}
  }elseif($event.type -ceq 'user' -and $part.type -ceq 'tool_result'){
   $value=if($part.content -is [string]){$part.content}else{ConvertTo-Json -InputObject $part.content -Compress -Depth 32}
   $label=if($part.is_error){'ツールエラー'}else{'ツール結果'}
   Save-ProgressText $label $value $true
  }
 }
}
