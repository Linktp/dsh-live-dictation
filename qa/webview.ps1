[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$dir = $env:TEST_WEBVIEW_SDK
$assembly = Join-Path $dir Microsoft.Web.WebView2.Core.dll
$env:PATH = (Join-Path $dir 'runtimes\win-x64\native') + ';' + $env:PATH
[void][Reflection.Assembly]::LoadFrom($assembly)
Add-Type -Path (Join-Path $PSScriptRoot WebTest.cs) -ReferencedAssemblies @(
  'System.dll', 'System.Core.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll',
  'System.Web.Extensions.dll', $assembly
)
[WebTest]::Run([Console]::ReadLine())
