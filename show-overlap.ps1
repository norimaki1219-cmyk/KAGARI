param(
 [string]$Base='origin/main',
 [string[]]$Path,
 [switch]$NoPr,
 [switch]$Strict
)
# 並行している作業と、同じファイルを触っていないかを見る（読むだけ。何も書き換えない。2026-12-19）。
# 着手の前と、PR を出す前に回す。重なりがあれば、相手が先に入るのを待つか、触る場所を分ける。
#   自分の側   ：今の枝が $Base から変えたファイル＋未コミットの変更＋ -Path で渡した「これから触るファイル」
#   相手の側   ：ほかの worktree（コミット済みと未コミット）・開いている PR・まだ main に入っていない手元の枝
#   -Path a,b  ：まだ何も変えていないときに、触る予定のファイルを渡す
#   -NoPr      ：GitHub に問い合わせない（gh が無い・通信できないとき）
#   -Strict    ：重なりがあれば終了コード 1 で終える
# 何も変えていない枝で -Path も無いときは、相手の側が触っているファイルの一覧だけを出す。
$ErrorActionPreference='Stop'
$oldEncoding=[Console]::OutputEncoding
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try{
 $repo=(& git -C $PSScriptRoot rev-parse --show-toplevel)
 if($LASTEXITCODE){throw 'git のリポジトリではありません'}
 function Get-Git([string]$Dir,[string[]]$Arguments){
  $out=@(& git -C $Dir -c core.quotepath=false @Arguments)
  if($LASTEXITCODE){throw "git $($Arguments -join ' ') に失敗（$Dir）"}
  $out | Where-Object { $_ }
 }
 # ある場所の HEAD（または枝）が $Base から変えたファイル
 function Get-Changed([string]$Dir,[string]$Ref){
  $fork=& git -C $Dir merge-base $Base $Ref
  if($LASTEXITCODE -or !$fork){ $global:LASTEXITCODE=0; return @() }
  Get-Git $Dir @('diff','--name-only',"$fork..$Ref")
 }
 function Get-Dirty([string]$Dir){ Get-Git $Dir @('diff','--name-only','HEAD') }

 $here=(Get-Git $repo @('rev-parse','--abbrev-ref','HEAD'))
 $mine=@(Get-Changed $repo 'HEAD') + @(Get-Dirty $repo) + @(Get-Git $repo @('ls-files','--others','--exclude-standard')) + @($Path | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim().Replace('\','/') } | Where-Object { $_ }) | Sort-Object -Unique

 # 相手の側：名前 → ファイルの一覧
 $others=[ordered]@{}
 $seen=New-Object System.Collections.Generic.HashSet[string]
 [void]$seen.Add($here)
 $tree=$null
 foreach($line in (Get-Git $repo @('worktree','list','--porcelain'))){
  if($line -like 'worktree *'){ $tree=$line.Substring(9) }
  elseif($line -like 'branch *' -and $tree){
   $branch=$line.Substring(7) -replace '^refs/heads/',''
   if((Resolve-Path -LiteralPath $tree).Path -ne (Resolve-Path -LiteralPath $repo).Path){
    [void]$seen.Add($branch)
    $files=@(Get-Changed $tree 'HEAD') + @(Get-Dirty $tree) | Sort-Object -Unique
    if($files){ $others["worktree $branch"]=$files }
   }
   $tree=$null
  }
 }
 if(!$NoPr){
  try{
   if(!(Get-Command gh -ErrorAction SilentlyContinue)){throw 'gh がありません'}
   $json=& gh pr list --state open --limit 100 --json number,headRefName,files
   if($LASTEXITCODE){throw 'gh pr list に失敗'}
   # PowerShell 5.1 では、@(… | ConvertFrom-Json) が「配列を1つ持つ配列」になり、PR が2本以上あると1件にまとまる。変数に受けてから回す
   $prs=$json | ConvertFrom-Json
   foreach($pr in $prs){
    if($pr.headRefName -eq $here){ continue }
    [void]$seen.Add($pr.headRefName)
    $files=@($pr.files | ForEach-Object { $_.path })
    if($files){
     $key="worktree $($pr.headRefName)"
     if($others.Contains($key)){
      $merged=@($others[$key]) + $files | Sort-Object -Unique
      $others.Remove($key); $others["PR #$($pr.number) $($pr.headRefName)（worktree あり）"]=$merged
     }else{ $others["PR #$($pr.number) $($pr.headRefName)"]=$files }
    }
   }
  }catch{ $global:LASTEXITCODE=0; "（開いている PR は見ていません：$($_.Exception.Message)）" }
 }
 foreach($branch in (Get-Git $repo @('for-each-ref','--format=%(refname:short)','--no-merged',$Base,'refs/heads'))){
  if($seen.Contains($branch)){ continue }
  $files=@(Get-Changed $repo $branch)
  if($files){
   $behind=(Get-Git $repo @('rev-list','--count',"$branch..$Base"))
   $others["枝 $branch（$Base から $behind 遅れ・PR なし）"]=$files
  }
 }

 if(!$others.Count){ '並行している作業はありません（ほかの worktree・開いている PR・未マージの枝が無い）'; return }
 if(!$mine){
  "今の枝（$here）はまだ何も変えていません。並行している作業が触っているファイル："
  foreach($who in $others.Keys){ "  $who"; $others[$who] | ForEach-Object { "    $_" } }
  '触る予定のファイルが決まったら -Path で渡すと、重なりだけを出します。'
  return
 }
 "相手の側：$($others.Keys -join ' ／ ')"
 $hits=0
 foreach($file in $mine){
  $who=@($others.Keys | Where-Object { $others[$_] -contains $file })
  if($who){ $hits++; "重なり：$file"; $who | ForEach-Object { "    $_" } }
 }
 if(!$hits){ "重なりなし（自分の側 $(@($mine).Count) ファイル・相手の側 $($others.Count) 件）"; return }
 "重なり $hits ファイル（自分の側 $(@($mine).Count) ファイル・相手の側 $($others.Count) 件）。相手が先に入るのを待つか、触る場所を分ける。"
 if($Strict){ exit 1 }
}finally{ [Console]::OutputEncoding=$oldEncoding }
