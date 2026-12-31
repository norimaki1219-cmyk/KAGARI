# Store the agent's report alongside this specific request. Keep the original reply
# available even if an older agent omits the block or returns an invalid one.
$materialsBlock=[regex]::Match($reply,'(?ms)^\x60{3}kagari-materials[^\S\r\n]*\r?\n(.*?)^\x60{3}[^\S\r\n]*\r?$')
if($materialsBlock.Success){
 try{
  $record=ConvertFrom-Json -InputObject $materialsBlock.Groups[1].Value -ErrorAction Stop
  foreach($field in 'log','result'){
   if($record.$field -isnot [string] -or [string]::IsNullOrWhiteSpace($record.$field)){throw "missing $field"}
  }
  foreach($field in 'skills','inputs','outputs'){
   if($record.$field -isnot [array]){throw "missing $field"}
   foreach($item in $record.$field){if($item -isnot [string]){throw "invalid $field"}}
  }
  $recordPath=Join-Path $dir 'task-materials.json'
  $recordTemp=Join-Path $dir ('materials-'+[guid]::NewGuid().ToString('N')+'.tmp')
  [IO.File]::WriteAllText($recordTemp,($record|Select-Object log,result,skills,inputs,outputs|ConvertTo-Json -Depth 4),$utf)
  [IO.File]::Move($recordTemp,$recordPath)
  $reply=$reply.Remove($materialsBlock.Index,$materialsBlock.Length).Trim()
  if(!$reply){$reply=$record.result}
 }catch{Write-Verbose $_.Exception.Message}
}
$queueBlock=[regex]::Match($reply,'(?ms)^```kagari-queue[^\S\r\n]*\r?\n(.*?)^\x60{3}[^\S\r\n]*\r?$')
if($queueBlock.Success){
 $parsed=ConvertFrom-Json -InputObject $queueBlock.Groups[1].Value -ErrorAction Stop
 $items=@($parsed)
 if($items.Count -lt 1 -or $items.Count -gt 300){throw '作業キューの件数が範囲外です（1～300件）'}
 $rows=@($env:KAGARI_PROJECT,$env:KAGARI_AGENT)
 if($env:KAGARI_HISTORY_KEY){$rows+=("parent:"+$env:KAGARI_HISTORY_KEY)}
 foreach($item in $items){
  if($item.title -isnot [string] -or $item.action -isnot [string]){$rows+="invalid";continue}
  $title=($item.title -replace '[\t\r\n]+',' ').Trim()
  $action=($item.action -replace '[\t\r\n]+',' ').Trim()
  if(!$title -or !$action -or $title.Length -gt 300 -or $action.Length -gt 12000){$rows+="invalid";continue}
  $condition=([string]$item.condition -replace '[\t\r\n]+',' ').Trim()
  if($condition.Length -gt 240){$rows+="invalid";continue}
  $rows+=($title+[char]9+$action+[char]9+$condition)
 }
 $inbox=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\queue-inbox'
 [void][IO.Directory]::CreateDirectory($inbox)
 $id=[Guid]::NewGuid().ToString()
 $tmpQueue=Join-Path $inbox ($id+'.tmp')
 [IO.File]::WriteAllLines($tmpQueue,[string[]]$rows,$utf)
 [IO.File]::Move($tmpQueue,(Join-Path $inbox ($id+'.queue')))
 $reply=$reply.Remove($queueBlock.Index,$queueBlock.Length).TrimEnd()+[Environment]::NewLine+"作業キューへの登録受付　$($items.Count)件"
}

# A parent task may report on its children. Only the ids KAGARI listed for this run are accepted,
# and the state sent with the request must still be current when the update is applied.
$childBlock=[regex]::Match($reply,'(?ms)^\x60{3}kagari-children[^\S\r\n]*\r?\n(.*?)^\x60{3}[^\S\r\n]*\r?$')
if($childBlock.Success){
 $note=''
 try{
  $states=@{working=1;review=2;done=3}
  $listed=@{}
  $listPath=Join-Path $dir 'children.tsv'
  if([IO.File]::Exists($listPath)){
   foreach($line in [IO.File]::ReadAllLines($listPath)){
    $f=$line.Split([char]9)
    if($f.Count -ge 4){$listed[$f[0]]=$f}
   }
  }
  $parsed=ConvertFrom-Json -InputObject $childBlock.Groups[1].Value -ErrorAction Stop
  $sent=@();$refused=0;$seen=@{}
  foreach($item in @($parsed)){
   $id=[string]$item.id;$state=[string]$item.state
   if($seen.ContainsKey($id) -or !$listed.ContainsKey($id) -or !$states.ContainsKey($state) -or ($state -ceq 'done' -and [string]::IsNullOrWhiteSpace([string]$item.evidence))){$refused++;continue}
   $seen[$id]=$true
   $row=$listed[$id];$target=[string]$states[$state]
   if($row[1] -ceq $target){continue}
   $inbox=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\queue-inbox'
   [void][IO.Directory]::CreateDirectory($inbox)
   $key=[Guid]::NewGuid().ToString('N')
   $tmp=Join-Path $inbox ($key+'.tmp')
   [IO.File]::WriteAllText($tmp,(@($key,$id,$row[1],$target) -join [char]9),$utf)
   [IO.File]::Move($tmp,(Join-Path $inbox ($key+'.status')))
   $name=(@($row[2],$row[3])|Where-Object {$_}) -join ' / '
   $label=@{working='作業中';review='確認待ち';done='完了'}[$state]
   $why=(([string]$item.evidence) -replace '\s+',' ').Trim()
   $sent+='- '+$name+' → '+$label+$(if($why){'（'+$why+'）'})
  }
  if($sent.Count){$note='KAGARIに子タスクの状態の更新を依頼しました。'+[Environment]::NewLine+[Environment]::NewLine+($sent -join [Environment]::NewLine)}
  if($refused){$note+=$(if($note){[Environment]::NewLine+[Environment]::NewLine})+'子タスクの更新のうち'+$refused+'件は、対象外の作業か根拠のない完了のため反映していません。'}
 }catch{$note='子タスクの状態の更新は、形が読み取れず反映していません。'}
 $reply=$reply.Remove($childBlock.Index,$childBlock.Length).TrimEnd()
 # The completion marker must stay the last line.
 $marker=''
 $end=[regex]::Match($reply,'(?m)^KAGARI_TASK_COMPLETE\s*\z')
 if($end.Success){$marker=[Environment]::NewLine+'KAGARI_TASK_COMPLETE';$reply=$reply.Remove($end.Index).TrimEnd()}
 if($note){$reply=($reply+[Environment]::NewLine+[Environment]::NewLine+$note).Trim()}
 $reply+=$marker
}

# The host supplies the task identity and expected state; the model can only signal completion.
if($env:KAGARI_COMPLETE_ID -cmatch '^[a-f0-9]{32}$' -and $reply -cmatch '(?m)^KAGARI_TASK_COMPLETE\s*\z'){
 $inbox=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\queue-inbox'
 [void][IO.Directory]::CreateDirectory($inbox)
 $key=[Guid]::NewGuid().ToString('N')
 $attempt=Split-Path -Leaf $dir
 $origin=$env:KAGARI_HISTORY_KEY+'/'+$attempt
 $fields=@($key,$env:KAGARI_COMPLETE_ID,$env:KAGARI_EXPECTED_STATE,'3',$origin)
 $tmp=Join-Path $inbox ($key+'.tmp')
 [IO.File]::WriteAllText($tmp,($fields -join [char]9),$utf)
 [IO.File]::Move($tmp,(Join-Path $inbox ($key+'.status')))
 $reply=($reply -creplace '(?m)^KAGARI_TASK_COMPLETE\s*\z','').TrimEnd()+[Environment]::NewLine+'KAGARIに完了更新を依頼しました。'
}

if($env:KAGARI_DOCS_ID -cmatch '^[a-f0-9]{32}$'){
 $docsBlock=[regex]::Match($reply,'(?ms)^\x60{3}kagari-docs[^\S\r\n]*\r?\n(.*?)^\x60{3}[^\S\r\n]*\r?$')
 if($docsBlock.Success){
  $docs=ConvertFrom-Json -InputObject $docsBlock.Groups[1].Value -ErrorAction Stop
  $fields=@($env:KAGARI_DOCS_ID)
  foreach($slot in 'spec','log','result'){
   $value=$docs.$slot
   if($null -ne $value -and ($value -isnot [string] -or $value -match '[\x00-\x1f]')){throw '資料のパスが無効です。'}
   $fields+=[string]$value
  }
  if(@($fields[1..3]|Where-Object {$_}).Count -eq 0){throw '登録する資料が指定されていません。'}
  $inbox=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\queue-inbox'
  [void][IO.Directory]::CreateDirectory($inbox)
  $prefix=Join-Path $inbox ([Guid]::NewGuid().ToString('N'))
  [IO.File]::WriteAllText("$prefix.tmp",($fields -join [char]9),$utf)
  [IO.File]::Move("$prefix.tmp","$prefix.docs")
  $reply=$reply.Remove($docsBlock.Index,$docsBlock.Length).TrimEnd()+[Environment]::NewLine+'KAGARIに資料登録を依頼しました。'
 }
}
