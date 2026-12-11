$ErrorActionPreference='Stop'
$utf=[Text.UTF8Encoding]::new($false)
$OutputEncoding=[Console]::OutputEncoding=[Console]::InputEncoding=$utf
$dir=$env:KAGARI_CHECK_DIR
try {
 $request=[IO.File]::ReadAllText((Join-Path $dir 'request.md'))
 $tmp=Join-Path $dir 'review.tmp'
 $diagnostic=Join-Path $dir 'diagnostic.txt'
 $ErrorActionPreference='Continue'
 if($env:KAGARI_CHECK_AGENT -eq '0'){
  $request | & $env:KAGARI_CLI exec --skip-git-repo-check --sandbox read-only -o $tmp - 2>$diagnostic | Out-Null
 }else{
  $result=$request | & $env:KAGARI_CLI -p --output-format text --tools 'Read,Glob,Grep' --permission-mode plan 2>$diagnostic
  [IO.File]::WriteAllText($tmp,($result -join [Environment]::NewLine),$utf)
 }
 $code=$LASTEXITCODE
 $ErrorActionPreference='Stop'
 if($code -ne 0){throw ("チェックに失敗しました（終了コード "+$code+"） "+((Get-Content -LiteralPath $diagnostic -Tail 4) -join ' '))}
 if(!(Test-Path -LiteralPath $tmp) -or ![IO.File]::ReadAllText($tmp).Trim()){throw 'チェック結果が空でした。'}
 [IO.File]::WriteAllText($tmp,(Format-KagariVisualReport ([IO.File]::ReadAllText($tmp))),$utf)
 [IO.File]::Move($tmp,(Join-Path $dir 'reply.md'))
}catch{
 $errorFile=Join-Path $dir 'error.tmp'
 [IO.File]::WriteAllText($errorFile,$_.Exception.Message,$utf)
 [IO.File]::Move($errorFile,(Join-Path $dir 'error.txt'))
 exit 1
}
