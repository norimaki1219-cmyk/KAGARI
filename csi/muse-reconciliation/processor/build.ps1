$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('kagari-processor-'+[guid]::NewGuid().ToString('N'))
try{
 [void][IO.Directory]::CreateDirectory($stage)
 $runtime=& python -I -c "import openpyxl,sys; from pathlib import Path; print(Path(sys.base_prefix)/('python%d%d.dll'%sys.version_info[:2]))"
 if($LASTEXITCODE -or !(Test-Path -LiteralPath $runtime)){throw 'Python x64 and openpyxl are required'}
 $resource=Join-Path $stage runtime.txt
 [IO.File]::WriteAllText($resource,$runtime)
 $exe=Join-Path $stage KagariReconciliation.exe
 & "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /platform:x64 /target:exe "/out:$exe" "/resource:$resource,runtime" Processor.cs
 if($LASTEXITCODE){throw 'Launcher compilation failed'}
 & python -I -c "from zipfile import ZipFile; import sys; z=ZipFile(sys.argv[1],'a'); z.write('adapter.py','__main__.py'); z.write('../source/reconcile.py','reconcile.py'); z.close()" $exe
 if($LASTEXITCODE){throw 'Packaging failed'}
 & $exe --help
 if($LASTEXITCODE){throw 'Runtime check failed'}
 Copy-Item -LiteralPath $exe -Destination KagariReconciliation.exe -Force
}finally{Pop-Location}
