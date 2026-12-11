param([ValidateSet('send','read','patrol','link')][string]$Action)
$ErrorActionPreference='Stop'
$env:PSModulePath=Join-Path $PSHOME Modules
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$utf=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=$utf
[Console]::InputEncoding=$utf
try {
 $job=[Console]::In.ReadToEnd() | ConvertFrom-Json
 $token=$env:SLACK_BOT_TOKEN
 if(!$token){
  $path=Join-Path $env:LOCALAPPDATA 'slack_bot\secrets\bot-token.dpapi'
  $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($path).Trim())
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try{$token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 }
 $headers=@{Authorization="Bearer $token"}
 if($job.collector -eq "muse"){$peer="U0CE4BN2E4U"}elseif(!$job.collector -or $job.collector -eq "dots"){$peer="U0CDNM1HTNX"}else{throw "Unknown news collector."}
 function Slack($method,$argsMap){
  if($method -in 'chat.postMessage','conversations.open'){
   $result=Invoke-RestMethod -Uri "https://slack.com/api/$method" -Method Post -Headers $headers -TimeoutSec 25 -ContentType 'application/json; charset=utf-8' -Body $utf.GetBytes(($argsMap | ConvertTo-Json -Compress))
  }else{
   $query=($argsMap.GetEnumerator() | ForEach-Object {[Uri]::EscapeDataString($_.Key)+'='+[Uri]::EscapeDataString([string]$_.Value)}) -join '&'
   $result=Invoke-RestMethod -Uri "https://slack.com/api/${method}?$query" -Headers $headers -TimeoutSec 25
  }
  if(!$result.ok){throw "$method : $($result.error)"}
  return $result
 }
 if($Action -eq 'link'){
  $out=@{permalink=(Slack 'chat.getPermalink' @{channel=$job.channel;message_ts=$job.ts}).permalink}
 }elseif($Action -eq 'patrol'){
  if($job.day -notmatch '^\d{4}-\d\d-\d\d$' -or $job.id -cne ('KAGARI-NEWS-'+$job.collector.ToUpperInvariant()+'-'+$job.day)){throw 'Invalid patrol ID.'}
  # The helper may outlive KAGARI after a crash. Serialize reconciliation and posting here as well.
  $mutex=[Threading.Mutex]::new($false,('Local\KAGARI-News-'+$job.id))
  try{try{$held=$mutex.WaitOne(60000)}catch [Threading.AbandonedMutexException]{$held=$true}
   if(!$held){throw '巡回依頼の送信処理中です。'}
   $channel=(Slack 'conversations.open' @{users=$peer}).channel.id
   if($channel -notmatch '^D[A-Z0-9]+$'){throw 'Invalid patrol DM.'}
   $author=(Slack 'auth.test' @{}).user_id
   if(!$author){throw 'Cannot identify Slack sender.'}
   $start=[DateTimeOffset]::ParseExact(($job.day+'T00:00:00+09:00'),'yyyy-MM-ddTHH:mm:sszzz',[CultureInfo]::InvariantCulture)
   $query=@{channel=$channel;oldest=$start.ToUnixTimeSeconds();limit=100}
   $prefix=($job.prompt -split '。',2)[0]+'。'
   do{
    $page=Slack 'conversations.history' $query
    $match=$page.messages | Where-Object {$_.user -ceq $author -and $_.text -and $_.text.StartsWith($prefix) -and (!$_.thread_ts -or $_.thread_ts -eq $_.ts)} | Select-Object -First 1
    if($match){break}
    $query.cursor=$page.response_metadata.next_cursor
    if($page.has_more -and !$query.cursor){throw 'Slackの履歴を最後まで照合できません。'}
   }while($query.cursor)
   if(!$match){
    $sha=[Security.Cryptography.SHA256]::Create()
    try{$hash=$sha.ComputeHash($utf.GetBytes($job.id))}finally{$sha.Dispose()}
    $clientId=[Guid]::new([byte[]]$hash[0..15]).ToString()
    $match=Slack 'chat.postMessage' @{channel=$channel;text=$job.prompt;client_msg_id=$clientId;unfurl_links=$false;unfurl_media=$false}
   }
   if($match.ts -notmatch '^\d+\.\d+$'){throw 'Invalid patrol receipt.'}
   $out=@{channel=$channel;ts=$match.ts}
  }finally{if($held){$mutex.ReleaseMutex()};$mutex.Dispose()}
 }elseif($Action -eq 'send'){
  $response=Slack 'chat.postMessage' @{channel=$peer;text=$job.prompt;unfurl_links=$false;unfurl_media=$false}
  if($response.channel -notmatch '^D[A-Z0-9]+$' -or $response.ts -notmatch '^\d+\.\d+$'){throw 'Slack returned an invalid DM receipt.'}
  $out=@{channel=$response.channel;ts=$response.ts}
 }else{
  if(($job.channel -notmatch '^D[A-Z0-9]+$' -and !($job.channel -ceq 'C0CL6EFE3FE' -and $job.collector -ceq 'dots')) -or $job.ts -notmatch '^\d+\.\d+$'){throw 'Invalid DM receipt.'}
  $query=@{channel=$job.channel;ts=$job.ts;limit=100}
  $messages=@(do {
   $response=Slack 'conversations.replies' $query
   $response.messages | Where-Object { $_.user -ceq $peer -and $_.ts -ne $job.ts }
   $query.cursor=$response.response_metadata.next_cursor
  } while($query.cursor))
  if(!$messages.Count -and $job.channel -cne 'C0CL6EFE3FE'){
   $history=Slack 'conversations.history' @{channel=$job.channel;oldest=$job.ts;limit=40}
   $messages=@($history.messages | Where-Object {$_.user -ceq $peer -and $_.text -like "*$($job.id)*"} | Sort-Object ts)
  }
  $out=@{replies=@($messages | ForEach-Object {$_.text})}
 }
 [Console]::Write(($out | ConvertTo-Json -Depth 5 -Compress))
}catch{[Console]::Error.Write($_.Exception.Message);exit 1}
