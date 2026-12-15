param([Int64]$Window)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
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
function Get-Image {
  $bounds=New-Object CoffeeWindow+Bounds
  if(![CoffeeWindow]::GetWindowRect($target,[ref]$bounds)){throw 'Window moved'}
  $w=$bounds.right-$bounds.left
  $h=$bounds.bottom-$bounds.top
  if($w -lt 1 -or $h -lt 1 -or [long]$w*$h -gt 12000000){throw 'Invalid frame'}
  $bmp=New-Object Drawing.Bitmap($w,$h)
  try{
    $g=[Drawing.Graphics]::FromImage($bmp)
    $dc=$g.GetHdc()
    try{if(![CoffeeWindow]::PrintWindow($target,$dc,2)){throw 'Capture unavailable'}}
    finally{$g.ReleaseHdc($dc);$g.Dispose()}
    $light=$false
    for($i=1;$i -le 6;$i++){
      for($j=1;$j -le 6;$j++){
        if($bmp.GetPixel([int]($i*($w-1)/7),[int]($j*($h-1)/7)).GetBrightness() -gt 0.03){$light=$true}
      }
    }
    if(!$light){throw 'Black frame'}
    [double]$scale=[Math]::Min(1.0,[Math]::Min(1280.0/$w,896.0/$h))
    for($i=0;$i -lt 4;$i++){
      $small=New-Object Drawing.Bitmap($bmp,[int]($w*$scale),[int]($h*$scale))
      $stream=New-Object IO.MemoryStream
      try{
        $small.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
        if($stream.Length -le 262144){
          $hash=[Security.Cryptography.SHA256]::Create()
          try {$digest=[Convert]::ToBase64String($hash.ComputeHash($stream.ToArray()))} finally {$hash.Dispose()}
          Confirm-Target
          return @{image=[Convert]::ToBase64String($stream.ToArray());width=$small.Width;height=$small.Height;
            left=$bounds.left;top=$bounds.top;w=$w;h=$h;digest=$digest;clickable=([CoffeeWindow]::GetForegroundWindow() -eq $target)}
        }
      }finally{$stream.Dispose();$small.Dispose()}
      $scale*=0.7
    }
    throw 'Image budget exceeded'
  }finally{$bmp.Dispose()}
}
function Invoke-Point($Req){
  $now=Get-Image
  if(!$now.clickable -or $now.digest -cne $Req.digest -or $now.left -ne $Req.left -or $now.top -ne $Req.top -or $now.w -ne $Req.w -or $now.h -ne $Req.h){throw 'Image is stale'}
  $x=$now.left+[Math]::Floor($Req.x*$now.w/$now.width)
  $y=$now.top+[Math]::Floor($Req.y*$now.h/$now.height)
  if(![CoffeeWindow]::Click($target,$x,$y)){throw 'Point refused'}
  @{}
}
while($null -ne ($line=[Console]::ReadLine())){
  try {
    $req=ConvertFrom-Json -InputObject $line
    Confirm-Target
    $row=switch($req.method){
      'scan' { Get-State }
      'capture' { Get-Image }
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
