# Run only in the SSH user's already logged-in desktop, with a visible local stop panel.
param([Parameter(Mandatory)][Guid]$Device)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$root=Split-Path -Parent $PSScriptRoot
$config=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'device.json')|ConvertFrom-Json
if($config.id -ne $Device.ToString()){throw 'Device changed'}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$sessions=@(Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" | Where-Object {
 $_.SessionId -gt 0 -and (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid -ErrorAction SilentlyContinue).Sid -eq $identity.User.Value
} | Select-Object -ExpandProperty SessionId -Unique)
if($sessions.Count -ne 1){Write-Output 'desktop_login_required';return}
$node=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if(!$node -or (& $node -p 'parseInt(process.versions.node)') -lt 22){
 $node=Join-Path $root 'node-22.23.2.exe'
 $digest='0d0f5e39f9f3d9587bc19f73eab3c2c9c4903fd02d6dbf9c853dd81b3d95fad4'
 if(!(Test-Path -LiteralPath $node)){
  $download="$node.$([guid]::NewGuid()).tmp"
  try{
   Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -Uri 'https://nodejs.org/dist/v22.23.2/win-x64/node.exe' -OutFile $download
   if((Get-FileHash -LiteralPath $download).Hash -ne $digest){throw 'Invalid runtime'}
   [IO.File]::Move($download,$node)
  }catch{Write-Output 'desktop_runtime_unavailable';return}
  finally{[IO.File]::Delete($download)}
 }
 if((Get-FileHash -LiteralPath $node).Hash -ne $digest){throw 'Invalid runtime'}
}
[IO.File]::WriteAllText((Join-Path $root 'launch-status'),'starting')
$entry=Join-Path $PSScriptRoot 'device.mjs'
$action=New-ScheduledTaskAction -Execute $node -Argument ('"'+$entry+'" assist '+$Device.ToString()) -WorkingDirectory $PSScriptRoot
$principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$name='PI Coffee Desktop '+[guid]::NewGuid()
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings -Description 'One-time visible PI Coffee Desktop assistance'|Out-Null
try{
 Start-ScheduledTask -TaskName $name
 # Host confirms the actual authenticated socket, never rely on scheduler state.
 for($n=0;$n -lt 120;$n++){
  try{if([IO.File]::ReadAllText((Join-Path $root 'launch-status')) -in @('connected','disconnected','hotkey_unavailable','panel_error')){break}}catch{}
  Start-Sleep -Milliseconds 100
 }
 Write-Output 'started'
}finally{Unregister-ScheduledTask -TaskName $name -Confirm:$false}
