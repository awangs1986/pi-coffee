param([Int64]$Window)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. "$PSScriptRoot\native.ps1"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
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
    $sibling=$tree.GetFirstChild($element)
    while($null -ne $sibling -and $stack.Count -lt 256){
      $stack.Push($sibling)
      $sibling=$tree.GetNextSibling($sibling)
    }
    if($live.IsOffscreen){continue}
    $name=$live.Name
    $role=$live.ControlType.ProgrammaticName.Replace('ControlType.','').ToLowerInvariant()
    $id=($element.GetRuntimeId() -join '.')
    if(!$id -or $id.Length -gt 128 -or $name.Length -gt 128 -or (!$name -and $role -notin @('edit','list','document','pane','tree','datagrid'))){continue}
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
    [void]$nodes.Add($node)
  }
  Confirm-Target
  @{controls=$nodes.ToArray();truncated=($stack.Count -gt 0)}
}

function Invoke-Control($Req) {
  $el=$script:elements[[string]$Req.ref]
  if(!$el -or $el.Current.IsPassword -or !$el.Current.IsEnabled -or $el.Current.IsOffscreen -or $el.Current.Name -cne $Req.name) {throw 'Stale control'}
  $ancestor=$el
  $walk=[Windows.Automation.TreeWalker]::ControlViewWalker
  for($i=0;$i -lt 64 -and $null -ne $ancestor;$i++){
    if([Windows.Automation.Automation]::Compare($ancestor,$first)){break}
    $ancestor=$walk.GetParent($ancestor)
  }
  if(!$ancestor -or $i -ge 64){throw 'Not in this window'}
  Confirm-Target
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
