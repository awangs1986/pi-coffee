param([Int64]$Window,[ValidateSet('auto','print','wgc','dxgi')][string]$CaptureMode='auto',[switch]$Game)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot\VisualGuard.cs"))
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
# Some .NET Framework WinForms controls expose only a generic UIA Pane.
# Read the native child control's accessibility role, never guess by caption.
Add-Type -AssemblyName Accessibility
Add-Type -ReferencedAssemblies Accessibility,System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Accessibility;
public sealed class CoffeeAccessible {
  [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,[MarshalAs(UnmanagedType.Interface)] out object acc);
  [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd,uint flag);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out int pid);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int Style(IntPtr hwnd,int index);
  public AccessibleRole Role;
  public bool Checked;
  public bool Writable;
  public string Title, Text;
  static bool Owned(IntPtr root,IntPtr hwnd){
    int a,b;
    return hwnd!=IntPtr.Zero && hwnd!=root && GetAncestor(hwnd,2)==root && IsWindowVisible(hwnd) &&
      GetWindowThreadProcessId(root,out a)!=0 && GetWindowThreadProcessId(hwnd,out b)!=0 && a==b;
  }
  public static CoffeeAccessible Query(IntPtr root,IntPtr hwnd,string caption,string action,object desired){
    object value=null;
    try{
      if(!Owned(root,hwnd))return null;
      var iid=typeof(IAccessible).GUID;
      if(AccessibleObjectFromWindow(hwnd,0xfffffffc,ref iid,out value)!=0 || value==null)return null;
      var a=(IAccessible)value;
      var state=(AccessibleStates)Convert.ToInt32(a.get_accState(0));
      var role=(AccessibleRole)Convert.ToInt32(a.get_accRole(0));
      if((state&(AccessibleStates.Protected|AccessibleStates.Offscreen|AccessibleStates.Invisible|AccessibleStates.Unavailable|AccessibleStates.Mixed))!=0)return null;
      var info=new CoffeeAccessible{Role=role,Checked=(state&AccessibleStates.Checked)!=0};
      if(action=="text"||action=="edit"){
        // UIA can expose edit contents as a Pane name on older WinForms.
        // Require independent style and protected-state checks before reading.
        int style=Style(hwnd,-16);
        if(role!=AccessibleRole.Text||style==0||(style&0x20)!=0)return null;
        info.Title=a.get_accName(0)??"";
        info.Writable=(state&AccessibleStates.ReadOnly)==0&&(style&0x800)==0;
        if(action=="text"){
          info.Text=a.get_accValue(0)??"";
        }else{
          if(!info.Writable||info.Title!=caption||!(desired is string)||!Owned(root,hwnd)||!IsWindowEnabled(hwnd))return null;
          a.set_accValue(0,(string)desired);
        }
        return info;
      }
      if(a.get_accName(0)!=caption)return null;
      if(action=="read")return info;
      if(!Owned(root,hwnd)||!IsWindowEnabled(hwnd))return null;
      if(action=="set" && role==AccessibleRole.CheckButton && desired is bool) {
        if(info.Checked!=(bool)desired)a.accDoDefaultAction(0);
      }else if(action=="invoke" && role==AccessibleRole.PushButton)a.accDoDefaultAction(0);
      else return null;
      return info;
    }finally{if(value!=null && Marshal.IsComObject(value))Marshal.ReleaseComObject(value);}
  }
}
'@
$target=[IntPtr]$Window
$identity=Get-WindowIdentity $target
$first=[Windows.Automation.AutomationElement]::FromHandle($target)
function Confirm-Target {
  if ((Get-WindowIdentity $target) -cne $identity -or [CoffeeWindow]::IsIconic($target) -or ![CoffeeWindow]::IsWindowEnabled($target)) {throw 'Target no longer available'}
  if (![Windows.Automation.Automation]::Compare($first,[Windows.Automation.AutomationElement]::FromHandle($target))) {throw 'Target replaced'}
}
function Get-Pattern($Element,$Kind) {
  $p=$null
  if($Element.TryGetCurrentPattern($Kind,[ref]$p)) {return $p}
}
function Get-State {
  $script:elements=@{}
  $script:legacy=@{}
  $nodes=New-Object Collections.ArrayList
  $stack=New-Object Collections.Stack
  $tree=[Windows.Automation.TreeWalker]::ControlViewWalker
  $stack.Push($first)
  $count=0
  while($stack.Count -and $count -lt 256 -and $nodes.Count -lt 96){
    $element=$stack.Pop()
    $count++
    $live=$element.Current
    if($live.IsPassword){continue}
    $field=$null
    if($live.ClassName -match '^(WindowsForms[0-9]+\.)?EDIT(\.|$)'){
      $field=try{[CoffeeAccessible]::Query($target,[IntPtr]$live.NativeWindowHandle,'','text',$null)}catch{$null}
      if(!$field){continue}
    }
    $sibling=$tree.GetFirstChild($element)
    while($null -ne $sibling -and $stack.Count -lt 256){
      $stack.Push($sibling)
      $sibling=$tree.GetNextSibling($sibling)
    }
    if($live.IsOffscreen){continue}
    $name=if($field){$field.Title}else{$live.Name}
    $role=if($field){'edit'}else{$live.ControlType.ProgrammaticName.Replace('ControlType.','').ToLowerInvariant()}
    $id=($element.GetRuntimeId() -join '.')
    if(!$id -or $id.Length -gt 128 -or $name.Length -gt 128 -or (!$name -and $role -notin @('edit','list','document','pane','tree','datagrid'))){continue}
    if($field){
      $node=@{id=$id;role='edit';name=$name;value=$field.Text;enabled=$live.IsEnabled;actions=@()}
      if($field.Text.Length -gt 512){$node.value=$field.Text.Substring(0,512);$node.valueTruncated=$true}
      if($field.Writable){$node.actions=@('set')}
      $script:legacy[$id]=[IntPtr]$live.NativeWindowHandle
      $script:elements[$id]=$element
      [void]$nodes.Add($node)
      continue
    }
    $actions=@()
    $value=$name
    $toggle=Get-Pattern $element ([Windows.Automation.TogglePattern]::Pattern)
    $writer=Get-Pattern $element ([Windows.Automation.ValuePattern]::Pattern)
    if ($toggle -and $toggle.Current.ToggleState -ne 'Indeterminate'){
      $value=$toggle.Current.ToggleState -eq 'On'
      $actions+='set'
    } elseif($writer) {
      $value=$writer.Current.Value
      if(!$writer.Current.IsReadOnly -and $role -eq 'edit'){$actions+='set'}
    }
    if(Get-Pattern $element ([Windows.Automation.InvokePattern]::Pattern)){$actions+='invoke'}
    $selection=Get-Pattern $element ([Windows.Automation.SelectionItemPattern]::Pattern)
    if($selection){$actions+='select'}
    $expand=Get-Pattern $element ([Windows.Automation.ExpandCollapsePattern]::Pattern)
    $scroll=Get-Pattern $element ([Windows.Automation.ScrollPattern]::Pattern)
    $clipped=$value -is [string] -and $value.Length -gt 512
    if($clipped){$value=$value.Substring(0,512)}
    $script:elements[$id]=$element
    $node=@{id=$id;role=$role;name=$name;value=$value;enabled=$live.IsEnabled;actions=$actions}
    if($clipped){$node.valueTruncated=$true}
    if($selection){$node.selected=$selection.Current.IsSelected}
    if($expand -and $expand.Current.ExpandCollapseState -in @('Collapsed','Expanded')){
      $node.actions+='expand'
      $node.expanded=$expand.Current.ExpandCollapseState -eq 'Expanded'
    }
    if($scroll -and ($scroll.Current.VerticallyScrollable -or $scroll.Current.HorizontallyScrollable)){
      $node.actions+='scroll'
      $node.horizontal=$scroll.Current.HorizontalScrollPercent
      $node.vertical=$scroll.Current.VerticalScrollPercent
    }
    if($role -eq 'pane' -and !$node.actions.Count -and $live.FrameworkId -eq 'WinForm' -and $live.NativeWindowHandle){
      $handle=[IntPtr]$live.NativeWindowHandle
      $info=try{[CoffeeAccessible]::Query($target,$handle,$name,'read',$false)}catch{$null}
      if($info){
        switch($info.Role.ToString()){
          'StaticText' {$node.role='text'}
          'CheckButton' {$node.role='checkbox';$node.actions=@('set');$node.value=$info.Checked;$script:legacy[$id]=$handle}
          'PushButton' {$node.role='button';$node.actions=@('invoke');$script:legacy[$id]=$handle}
        }
      }
    }
    [void]$nodes.Add($node)
  }
  Confirm-Target
  @{controls=$nodes.ToArray();truncated=($stack.Count -gt 0)}
}

function Invoke-Control($Req) {
  $el=$script:elements[[string]$Req.ref]
  if(!$el -or $el.Current.IsPassword -or !$el.Current.IsEnabled -or $el.Current.IsOffscreen) {throw 'Stale control'}
  $ancestor=$el
  $walk=[Windows.Automation.TreeWalker]::ControlViewWalker
  for($i=0;$i -lt 64 -and $null -ne $ancestor;$i++){
    if([Windows.Automation.Automation]::Compare($ancestor,$first)){break}
    $ancestor=$walk.GetParent($ancestor)
  }
  if(!$ancestor -or $i -ge 64){throw 'Not in this window'}
  Confirm-Target
  $handle=$script:legacy[[string]$Req.ref]
  if($handle){
    $action=if($Req.op -eq 'set' -and $Req.value -is [string]){'edit'}else{$Req.op}
    if([IntPtr]$el.Current.NativeWindowHandle -ne $handle -or ![CoffeeAccessible]::Query($target,$handle,$Req.name,$action,$Req.value)){throw 'Changed legacy control'}
    return @{}
  }
  if($el.Current.Name -cne $Req.name) {throw 'Stale control'}
  switch($Req.op){
    'invoke' { $el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
    'select' { $el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select() }
    'expand' {
      $pattern=$el.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
      if($Req.value -isnot [bool]){throw 'Invalid expand value'}
      if($Req.value){$pattern.Expand()}else{$pattern.Collapse()}
    }
    'scroll' {
      $pattern=$el.GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern)
      switch($Req.value){
        'up'    {$pattern.Scroll('NoAmount','LargeDecrement')}
        'down'  {$pattern.Scroll('NoAmount','LargeIncrement')}
        'left'  {$pattern.Scroll('LargeDecrement','NoAmount')}
        'right' {$pattern.Scroll('LargeIncrement','NoAmount')}
        default {throw 'Invalid direction'}
      }
    }
    'set' {
      if($Req.value -is [bool]){
        $toggle=$el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
        if($toggle.Current.ToggleState -eq 'Indeterminate'){throw 'Unknown toggle state'}
        if(($toggle.Current.ToggleState -eq 'On') -ne $Req.value){$toggle.Toggle()}
      } else {
        if($el.Current.ControlType -ne [Windows.Automation.ControlType]::Edit){throw 'Not an editable field'}
        $el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string]$Req.value)
      }
    }
    default {throw 'Unsupported operation'}
  }
  @{}
}
if($Game){Add-Type -TypeDefinition ([IO.File]::ReadAllText("$PSScriptRoot\GamePort.cs"))}
function Read-Game {
  if(!$Game){throw 'Game unavailable'}
  $v=[CoffeeGamePort]::Read($target)
  if(!$v){return @{game=$null}}
  return @{game=@{epoch=$v[0];seq=$v[1];scene=$v[2];x=$v[3];y=$v[4];yaw=$v[5];released=$v[6]}}
}
function Invoke-Game($Req) {
  if(!$Game){throw 'Game unavailable'}
  if(![CoffeeGamePort]::Send($target,$Req.epoch,$Req.seq,$Req.scene,[string]$Req.key,$Req.durationMs)){throw 'Game refused'}
  return @{}
}
$script:sample=0
$script:displayCooldown=$null
$script:graphics=$false
function Read-ClientImage($Source,$Bounds){
  $r=$Bounds
  if($Source -eq 'print'){
    $bmp=New-Object Drawing.Bitmap($r.Width,$r.Height)
    try{
      $g=[Drawing.Graphics]::FromImage($bmp)
      $dc=$g.GetHdc()
      try{if(![CoffeeWindow]::PrintWindow($target,$dc,2)){throw 'Capture unavailable'}}
      finally{$g.ReleaseHdc($dc);$g.Dispose()}
      return $bmp
    } catch {$bmp.Dispose();throw}
  }
  if(!$script:graphics){
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Reflection.Assembly]::LoadFrom((Join-Path $PSScriptRoot 'CoffeeGraphics.dll'))
    $script:graphics=$true
  }
  if($Source -eq 'dxgi'){
    if($CaptureMode -ne 'dxgi' -or ![VisualGuard]::ScreenOwner($target,$r)){throw 'Display not approved'}
    $bmp=[OutputCapture]::Capture($r)
    if(![VisualGuard]::ScreenOwner($target,$r)){$bmp.Dispose();throw 'Display changed'}
    return $bmp
  }
  return [WindowCapture]::Capture($target)
}
function Get-Image($Point){
  $bounds=New-Object CoffeeWindow+Bounds
  if(![CoffeeWindow]::GetWindowRect($target,[ref]$bounds)){throw 'Window moved'}
  $w=$bounds.right-$bounds.left
  $h=$bounds.bottom-$bounds.top
  if($w -lt 1 -or $h -lt 1 -or [long]$w*$h -gt 12000000){throw 'Invalid frame'}
  $rect=[Drawing.Rectangle]::FromLTRB($bounds.left,$bounds.top,$bounds.right,$bounds.bottom)
  $old=if($Point){[VisualGuard]::Take()}
  if($Point -and !$old){throw 'Expired'}
  $sources=if($CaptureMode -eq 'auto'){@('print','wgc')}else{@($CaptureMode)}
  if($Point){$sources=@($script:lastSource)}
  $fallback=$null
  if(!$Point -and $CaptureMode -eq 'dxgi' -and $script:displayCooldown -and $script:displayCooldown.ElapsedMilliseconds -lt 30000){
    if(![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
    $sources=@('wgc')
    $fallback='display_cooldown'
  }
  foreach($source in $sources){
    $bmp=$null
    try{
      Confirm-Target
      $sw=[Diagnostics.Stopwatch]::StartNew()
      try{$bmp=Read-ClientImage $source $rect}
      catch{
        # A failed ownership/protection check is terminal. Only a timeout
        # may switch to a new capture of the already authorised window.
        if($source -ne 'dxgi' -or $Point -or $_.Exception.GetBaseException() -isnot [TimeoutException]){throw}
        if(![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
        Confirm-Target
        $source='wgc'
        $fallback='display_timeout'
        $script:displayCooldown=[Diagnostics.Stopwatch]::StartNew()
        $bmp=Read-ClientImage $source $rect
      }
      $area=$rect
      if($source -eq 'wgc' -and ($bmp.Width -ne $w -or $bmp.Height -ne $h)){
        $area=[VisualGuard]::Frame($target)
        if(!$rect.Contains($area)){throw 'Outside window'}
      }
      if($bmp.Width -ne $area.Width -or $bmp.Height -ne $area.Height){throw 'Geometry mismatch'}
      $vision=New-Object VisualGuard($target,$bmp,$area.X,$area.Y,$source)
      if(!$vision.visible){throw 'Blank client'}
      $again=New-Object CoffeeWindow+Bounds
      if(![CoffeeWindow]::GetWindowRect($target,[ref]$again) -or $again.left -ne $rect.X -or $again.top -ne $rect.Y -or $again.right -ne $rect.Right -or $again.bottom -ne $rect.Bottom){throw 'Window changed'}
      Confirm-Target
      if($Point){
        if(!$vision.Allows($old,$Point.px,$Point.py)){throw 'Target changed'}
        if($CaptureMode -eq 'dxgi' -and ![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
        return $true
      }
      [double]$scale=[Math]::Min(1.0,[Math]::Min(1280.0/$area.Width,896.0/$area.Height))
      for($i=0;$i -lt 4;$i++){
        $small=New-Object Drawing.Bitmap($bmp,[int]($area.Width*$scale),[int]($area.Height*$scale))
        $stream=New-Object IO.MemoryStream
        try{
          $small.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
          if($stream.Length -le 262144){
            Confirm-Target
            if($CaptureMode -eq 'dxgi' -and ![VisualGuard]::ScreenOwner($target,$rect)){throw 'Display changed'}
            $script:sample++
            $script:displayWidth=$small.Width
            $script:displayHeight=$small.Height
            $script:displayBounds=$area
            $script:lastSource=$source
            $changed=$vision.Remember()
            return @{image=[Convert]::ToBase64String($stream.ToArray());width=$small.Width;height=$small.Height;
              seq=$script:sample;source=$source;fallback=$fallback;ageMs=$sw.ElapsedMilliseconds;changed=@($changed);
              clickable=($vision.detail -and [CoffeeWindow]::GetForegroundWindow() -eq $target)}
          }
        }finally{$stream.Dispose();$small.Dispose()}
        $scale*=0.7
      }
      throw 'Image budget exceeded'
    }catch{
      if($Point -or $CaptureMode -ne 'auto' -or $source -ne 'print'){throw}
    }finally{if($bmp){$bmp.Dispose()}}
  }
  throw 'No frame'
}
function Invoke-Point($Req){
  try{
    if($Req.seq -ne $script:sample -or [CoffeeWindow]::GetForegroundWindow() -ne $target){throw 'Stale'}
    $r=$script:displayBounds
    $x=$r.X+[Math]::Floor($Req.x*$r.Width/$script:displayWidth)
    $y=$r.Y+[Math]::Floor($Req.y*$r.Height/$script:displayHeight)
    $ok=Get-Image @{px=$x;py=$y}
    if(!$ok){throw 'No evidence'}
    Confirm-Target
  } catch {return @{error='stale_target';notSent=$true}}
  if(![CoffeeWindow]::Click($target,$x,$y)){throw 'Point refused'}
  @{}
}
while($null -ne ($line=[Console]::ReadLine())){
  try {
    $req=ConvertFrom-Json -InputObject $line
    Confirm-Target
    $row=switch($req.method){
      'scan' { Get-State }
      'gameState' { Read-Game }
      'pulse' { Invoke-Game $req }
      'capture' { Get-Image $null }
      'reset' { [VisualGuard]::Reset(); $script:displayCooldown=$null; @{} }
      'act' { Invoke-Control $req }
      'click' { Invoke-Point $req }
      default { throw 'Invalid method' }
    }
    $row.identity=$identity
    [Console]::WriteLine((ConvertTo-Json -InputObject $row -Compress -Depth 5))
  } catch {
    [Console]::WriteLine('{"error":"Window operation unavailable"}')
  }
}
