function Format-KagariVisualReport([string]$Report) {
 $lines=$Report -split '\r?\n'
 $visible=[Collections.Generic.List[string]]::new()
 $fence=''
 foreach($line in $lines){
  $s=$line.Trim()
  if($fence){
   if($s -match ('^'+[regex]::Escape($fence[0].ToString())+'{'+$fence.Length+',}$')){$fence=''}
   continue
  }
  if($s -match '^(`{3,}|~{3,})'){$fence=$Matches[1];$visible.Add('');continue}
  $visible.Add($s)
 }
 for($i=1;$i+1 -lt $visible.Count;$i++){
  $rule=$visible[$i].Trim('|').Split('|')
  if($rule.Count -lt 2 -or @($rule | Where-Object {$_.Trim() -notmatch '^:?-{3,}:?$'}).Count){continue}
  $header=[regex]::Split($visible[$i-1].Trim('|'),'(?<!\\)\|')
  $row=[regex]::Split($visible[$i+1].Trim('|'),'(?<!\\)\|')
  if($header.Count -eq $rule.Count -and $row.Count -eq $rule.Count -and ($row -join '').Trim() -and ($header -join '').Trim()){return $Report}
 }
 $rows=[Collections.Generic.List[string]]::new()
 $section='回答'
 foreach($s in $visible){
  if(!$s -or $s.StartsWith('|')){continue}
  if($s -match '^#{1,6}\s+(.+)$'){$section=$Matches[1];continue}
  $value=($s -replace '^[-*+]\s+','').Replace('|','\|')
  $rows.Add('| '+$section.Replace('|','\|')+' | '+$value+' |')
  if($rows.Count -ge 4){break}
 }
 if(!$rows.Count){$rows.Add('| 回答形式 | コードまたは構造化データ。内容は本文を参照。 |')}
 return "| 項目 | 回答の要点 |`n| --- | --- |`n"+($rows -join "`n")+"`n`n"+$Report
}
