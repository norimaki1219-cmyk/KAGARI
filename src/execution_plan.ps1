param([string]$Project,[string]$TaskKey,[datetime]$Day=(Get-Date))
$root=Join-Path $env:LOCALAPPDATA 'RustAIWorkspace\cycle-plans'
$key=[IO.Path]::GetFullPath(($Project -replace '^\\\\\?\\','')).TrimEnd('\').ToUpperInvariant()
$sha=[Security.Cryptography.SHA256]::Create()
try{$projectKey=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','')}finally{$sha.Dispose()}
$monday=$Day.AddDays(-(([int]$Day.DayOfWeek+6)%7))
$periods=@("day-"+$Day.ToString('yyyy-MM-dd');"week-"+$monday.ToString('yyyy-MM-dd');"month-"+$Day.ToString('yyyy-MM')+"-01")
foreach($scope in @($projectKey,'portfolio')){
 foreach($period in $periods){
  $file=Join-Path (Join-Path $root $scope) ($period+'.xml')
  if(![IO.File]::Exists($file)){continue}
  $doc=New-Object System.Xml.XmlDocument
  $doc.XmlResolver=$null
  $doc.Load($file)
  $steps=@($doc.SelectNodes('/plan/step'))
  for($i=0;$i -lt $steps.Count;$i++){
   if($steps[$i].GetAttribute('key') -ne $TaskKey){continue}
   $scopeName=if($scope -eq 'portfolio'){'全プロジェクト'}else{'プロジェクト'}
   $p=$doc.DocumentElement
   "### "+$scopeName+"　"+$p.GetAttribute('start')+" ～ "+$p.GetAttribute('end')
   "目標　"+$p.SelectSingleNode('goal').InnerText
   "実行順　"+($i+1)+" / "+$steps.Count+"　"+$steps[$i].InnerText
   if($p.SelectSingleNode('criterion') -and $p.SelectSingleNode('criterion').InnerText){"達成条件　"+$p.SelectSingleNode('criterion').InnerText}
   if($p.GetAttribute('review')){"確認日　"+$p.GetAttribute('review')}
   ""
   break
  }
 }
}
