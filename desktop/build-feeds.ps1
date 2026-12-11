$ErrorActionPreference='Stop'
$r=Split-Path $PSScriptRoot; $net="$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319"
$libs=@('WPF/PresentationCore.dll','WPF/PresentationFramework.dll','WPF/WindowsBase.dll','System.Runtime.Serialization.dll','System.Security.dll','Microsoft.VisualBasic.dll','System.IO.Compression.dll','System.IO.Compression.FileSystem.dll','System.Xaml.dll','System.Xml.Linq.dll','System.Net.Http.dll','System.Web.Extensions.dll','System.ServiceProcess.dll')|%{"/r:$net/$_"}
$libs+=@('Core','Wpf')|%{"/r:$r/Microsoft.Web.WebView2.$_.dll"}
$entry=Join-Path $PSScriptRoot "FeedEntry.cs"; $src=Get-ChildItem "$r/ui/*.cs"|% FullName
& "$net/csc.exe" /nologo /target:exe /main:FeedEntry /platform:x64 /optimize+ /codepage:65001 "/out:$r/KAGARI.Feeds.exe" @libs @src $entry
if($LASTEXITCODE){throw '収集処理のビルドに失敗しました'}
