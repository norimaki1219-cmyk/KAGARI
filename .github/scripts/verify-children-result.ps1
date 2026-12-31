# queue_result.ps1 in isolation: a parent's reply may update only the listed children. No AI, no real store.
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot '..\..\src\queue_result.ps1'
$root=Join-Path ([IO.Path]::GetTempPath()) ('kagari-children-'+[Guid]::NewGuid().ToString('N'))
$savedLocal=$env:LOCALAPPDATA;$savedId=$env:KAGARI_COMPLETE_ID;$savedDocs=$env:KAGARI_DOCS_ID
$utf=[Text.UTF8Encoding]::new($false);$fence='```'
$a='a'*32;$b='b'*32;$c='c'*32;$d='d'*32
function Invoke-Result([string]$json,[string]$tail='',[bool]$withList=$true){
 $dir=Join-Path $root ([Guid]::NewGuid().ToString('N'));$null=[IO.Directory]::CreateDirectory($dir)
 $env:LOCALAPPDATA=Join-Path $dir 'local'
 if($withList){[IO.File]::WriteAllText((Join-Path $dir 'children.tsv'),"$a`t0`tcity`tone`t`n$b`t1`tcity`ttwo`tcond`n$c`t1`t`tthree`t`n",$utf)}
 $reply="body`r`n`r`n${fence}kagari-children`r`n$json`r`n${fence}$tail"
 . ([scriptblock]::Create([IO.File]::ReadAllText($source)))
 $inbox=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\queue-inbox'
 $files=@(if(Test-Path $inbox){Get-ChildItem $inbox -File})
 [pscustomobject]@{Reply=$reply;Names=@($files|ForEach-Object Extension);Rows=@($files|ForEach-Object {,([IO.File]::ReadAllText($_.FullName).Split([char]9))})}
}
function Assert($ok,[string]$what){if(!$ok){throw "FAILED: $what"}}
try{
 $env:KAGARI_COMPLETE_ID='';$env:KAGARI_DOCS_ID=''
 $r=Invoke-Result "[{`"id`":`"$a`",`"state`":`"working`"},{`"id`":`"$b`",`"state`":`"done`",`"evidence`":`"log.txt`"},{`"id`":`"$c`",`"state`":`"working`"}]"
 Assert ($r.Rows.Count -eq 2) 'two changes, the unchanged one is not sent'
 $got=@($r.Rows|ForEach-Object {$_[1..3] -join ','}|Sort-Object)
 Assert (($got -join ';') -ceq "$a,0,1;$b,1,3") 'id, state at request time, new state'
 Assert (@($r.Rows|Where-Object {$_.Count -ne 4 -or $_[0] -notmatch '^[0-9a-f]{32}$'}).Count -eq 0) 'four fields and a key'
 Assert (@($r.Names|Where-Object {$_ -ne '.status'}).Count -eq 0) 'only finished files'
 Assert ($r.Reply.StartsWith('body') -and !$r.Reply.Contains('kagari-children') -and $r.Reply.Contains('city / two') -and $r.Reply.Contains('log.txt')) 'reply shows the changes'

 $r=Invoke-Result "[{`"id`":`"$d`",`"state`":`"done`",`"evidence`":`"x`"},{`"id`":`"$b`",`"state`":`"done`"},{`"id`":`"$a`",`"state`":`"todo`"}]"
 Assert ($r.Rows.Count -eq 0 -and $r.Reply.Contains('3')) 'unlisted id, done without evidence and unknown state are refused'

 $r=Invoke-Result "[{`"id`":`"$b`",`"state`":`"review`"},{`"id`":`"$b`",`"state`":`"done`",`"evidence`":`"x`"}]"
 Assert ($r.Rows.Count -eq 1 -and $r.Rows[0][3] -ceq '2') 'one change per child'

 $r=Invoke-Result '[{broken'
 Assert ($r.Rows.Count -eq 0 -and $r.Reply.StartsWith('body')) 'a broken block keeps the reply'

 $r=Invoke-Result "[{`"id`":`"$a`",`"state`":`"working`"}]" '' $false
 Assert ($r.Rows.Count -eq 0) 'nothing is accepted without the list'

 $r=Invoke-Result "[{`"id`":`"$a`",`"state`":`"working`"}]" "`r`nKAGARI_TASK_COMPLETE"
 Assert ($r.Reply -cmatch '(?m)^KAGARI_TASK_COMPLETE\s*\z') 'the completion marker stays last'
 Write-Host 'PASS children result: listed children only, state at request time kept, evidence needed for done, reply kept'
}finally{
 $env:LOCALAPPDATA=$savedLocal;$env:KAGARI_COMPLETE_ID=$savedId;$env:KAGARI_DOCS_ID=$savedDocs
 if([IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
}
