param([int]$Panel)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
if(![CoffeeWindow]::ActiveDesktop()){throw 'Desktop unavailable'}
# A process can own multiple documents. MainWindowHandle only returns one.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class CoffeeTop {
  private delegate bool Visit(IntPtr h, IntPtr context);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Visit cb, IntPtr ctx);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h,StringBuilder text,int n);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr h,int attribute,out int value,int size);
  public static IntPtr[] All(){
    var list=new List<IntPtr>();
    EnumWindows((h,ctx)=>{list.Add(h);return true;}, IntPtr.Zero);
    return list.ToArray();
  }
  public static string Title(IntPtr h){
    int hidden;
    if(DwmGetWindowAttribute(h,14,out hidden,4)==0 && hidden!=0)return "";
    var text=new StringBuilder(512);
    return GetWindowText(h,text,512)>0?text.ToString():"";
  }
}
'@
$rows=foreach($handle in [CoffeeTop]::All()){
 try{
  if(![CoffeeWindow]::IsWindowVisible($handle) -or ![CoffeeWindow]::IsWindowEnabled($handle)){continue}
  [int]$ownerId=0
  [void][CoffeeWindow]::GetWindowThreadProcessId($handle,[ref]$ownerId)
  if(!$ownerId -or $ownerId -eq $Panel -or $ownerId -eq $PID){continue}
  $title=[CoffeeTop]::Title($handle)
  if(!$title){continue}
  $identity=Get-WindowIdentity $handle
  $proc=Get-Process -Id $ownerId
  if($proc.ProcessName -in @('ShellExperienceHost','SearchHost','StartMenuExperienceHost')){continue}
  [pscustomobject]@{app=$proc.ProcessName;title=$title;handle=[string]$handle;identity=$identity}
 }catch{}
}
[Console]::WriteLine((ConvertTo-Json -InputObject @($rows) -Compress))
