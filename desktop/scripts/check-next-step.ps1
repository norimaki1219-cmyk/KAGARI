# 「次にすること」の候補づくりの検証（画面は使わないので、KAGARI を開いたままでも回せる）
$ErrorActionPreference='Stop'
node (Join-Path $PSScriptRoot 'check-next-step.cjs')
if($LASTEXITCODE){throw '次にすることの候補の検証に失敗'}
