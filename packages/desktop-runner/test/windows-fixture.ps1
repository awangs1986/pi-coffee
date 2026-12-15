param([string]$OutputPath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$window=New-Object Windows.Forms.Form
$window.Text='Coffee Runner Fixture'
$window.Width=320
$window.Height=215
$window.ShowInTaskbar=$false
$window.StartPosition='Manual'
$window.Location=New-Object Drawing.Point(20,20)
$button=New-Object Windows.Forms.Button
$button.Text='Apply'
$button.Location=New-Object Drawing.Point(30,45)
$check=New-Object Windows.Forms.CheckBox
$check.Text='Sync'
$check.Location=New-Object Drawing.Point(30,10)
$label=New-Object Windows.Forms.Label
$label.Text='Ready'
$label.Location=New-Object Drawing.Point(160,45)
$title=New-Object Windows.Forms.TextBox
$title.AccessibleName='Title'
$title.Location=New-Object Drawing.Point(30,80)
$title.Text='Before'
$secret=New-Object Windows.Forms.TextBox
$secret.Location=New-Object Drawing.Point(30,110)
$secret.UseSystemPasswordChar=$true
$secret.Text='FixturePrivate'
$window.Controls.AddRange(@($button,$check,$label,$title,$secret))
$button.Add_Click({
 if ($check.Checked -and $title.Text -ceq 'Edited') { $label.Text='Applied' }
})
$window.Add_Shown({[IO.File]::WriteAllText($OutputPath, [string]$window.Handle.ToInt64())})
$timer=New-Object Windows.Forms.Timer
$timer.Interval=45000
$timer.Add_Tick({$window.Close()})
$timer.Start()
[Windows.Forms.Application]::Run($window)
