# 検証スクリプトの形の確かめ（何も起動しない。数秒で終わる。KAGARI を開いたままでも、GitHub の上でも回せる）。
# 並行する変更で実際に起きた形のくずれを、マージの前に止める（2026-12-19）。
#   1. 台本（check-*.cjs・.mjs）と入口（check-*.ps1）が組になっている（入口が無い台本は check-all.ps1 から回されない）
#   2. desktop/scripts と直下の .ps1 が Windows PowerShell 5.1 で読める（日本語を含むのに BOM が無いと構文エラーになる）
#   3. 追跡しているファイルに、衝突の印（<<<<<<< など）が残っていない
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$bad=New-Object System.Collections.Generic.List[string]

# 1. 台本と入口の組
$entries=@(Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'check-*.ps1' | Where-Object { $_.Name -ne 'check-all.ps1' } | ForEach-Object { $_.BaseName })
$plays=@(Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object { $_.Name -like 'check-*' -and ($_.Extension -eq '.cjs' -or $_.Extension -eq '.mjs') } | ForEach-Object { $_.BaseName })
foreach($play in $plays){ if($entries -notcontains $play){ $bad.Add("入口が無い台本：desktop/scripts/$play（同じ名前の .ps1 を足す。無いと check-all.ps1 から回されない）") } }
foreach($entry in $entries){ if($plays -notcontains $entry){ $bad.Add("台本が無い入口：desktop/scripts/$entry.ps1") } }

# 2. .ps1 が 5.1 で読める
$scripts=@(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1') + @(Get-ChildItem -LiteralPath $repo -Filter '*.ps1')
foreach($file in $scripts){
 $rel=$file.FullName.Substring($repo.Length+1).Replace('\','/')
 $bytes=[IO.File]::ReadAllBytes($file.FullName)
 $bom=$bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
 $wide=$false; foreach($b in $bytes){ if($b -gt 0x7F){ $wide=$true; break } }
 if($wide -and !$bom){ $bad.Add("BOM が無い：$rel（日本語を含む .ps1 は BOM 付きの UTF-8 で保存する）"); continue }
 $errors=$null
 $null=[Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$null,[ref]$errors)
 if($errors){ $bad.Add("構文エラー：$rel $($errors[0].Extent.StartLineNumber)行目 $($errors[0].Message)") }
}

# 3. 衝突の印（git が無い場所では飛ばす）
if(Get-Command git -ErrorAction SilentlyContinue){
 $marks=@(& git -C $repo -c core.quotepath=false grep -n -I -E '^(<<<<<<<|>>>>>>>) ' -- . ':!vendor')
 foreach($mark in $marks){ $bad.Add("衝突の印が残っている：$mark") }
 $global:LASTEXITCODE=0   # 見つからないとき git grep は 1 を返す。呼び出し側に失敗と伝えない
}

if($bad.Count){ $bad | ForEach-Object { "NG $_" }; throw "検証スクリプトの形の確かめに失敗（$($bad.Count)件）" }
"検証スクリプトの形：成功（入口 $($entries.Count)本・.ps1 $($scripts.Count)本）"
