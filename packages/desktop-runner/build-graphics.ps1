# Optional, build on x64 Windows with the Windows 10/11 SDK. No downloads.
$ErrorActionPreference='Stop'
$net=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$kits=Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Windows Kits\10\UnionMetadata'
$metadata=Get-ChildItem -Path "$kits\10.*\Windows.winmd" | Sort-Object -Property FullName -Descending | Select-Object -First 1
if(!$metadata){throw 'Install a Windows 10/11 SDK to build the graphics backend'}
& "$net\csc.exe" /nologo /optimize+ /target:library /platform:x64 /r:System.Windows.Forms.dll /r:System.Drawing.dll "/r:$net\System.Runtime.WindowsRuntime.dll" "/r:$net\System.Runtime.dll" "/r:$($metadata.FullName)" "/out:$PSScriptRoot\CoffeeGraphics.dll" "$PSScriptRoot\Graphics.cs"
if($LASTEXITCODE -ne 0){throw 'Graphics build failed'}
