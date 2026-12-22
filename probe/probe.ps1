# Throwaway: what an update of Gui on Windows does, measured from outside. One group per job.
param([Parameter(Mandatory)][string]$Build, [Parameter(Mandatory)][string]$Group)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -Path (Join-Path $PSScriptRoot 'Watch.cs')
Add-Type -AssemblyName System.Drawing, System.Windows.Forms

$root = Split-Path $PSScriptRoot
$out = Join-Path $root 'probe-out'
New-Item -ItemType Directory -Force $out | Out-Null
$Setup = (Get-ChildItem (Join-Path $root "setups\$Build") -Filter 'Gui-*-x64-setup.exe' | Select-Object -First 1).FullName
$MainSetup = (Get-ChildItem (Join-Path $root 'setups\main') -Filter 'Gui-*-x64-setup.exe' | Select-Object -First 1).FullName
$Inst = Join-Path $env:LOCALAPPDATA 'Programs\Gui'
$Exe = Join-Path $Inst 'Gui.exe'
$StartLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Gui.lnk'
$DeskLnk = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Gui.lnk'
$Temp = (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName

function Say([string]$text) { Write-Host ('[{0:HH:mm:ss.f}] {1}' -f (Get-Date), $text) }
function Section([string]$text) { Write-Host ''; Write-Host "=== $Build / $text" }
function Until([scriptblock]$test, [double]$seconds) {
  $end = [DateTime]::UtcNow.AddSeconds($seconds)
  while ([DateTime]::UtcNow -lt $end) { if (& $test) { return $true }; [Threading.Thread]::Sleep(15) }
  return $false
}
function Save-Area($area, [string]$name) {
  if ($area.Width -le 0 -or $area.Height -le 0) { return }
  $bmp = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($area.X, $area.Y, 0, 0, $area.Size)
    $bmp.Save((Join-Path $out "$Build-$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  } catch { Say "no screenshot $name`: $_" } finally { $g.Dispose(); $bmp.Dispose() }
}
function Shot([string]$name) { Save-Area ([System.Windows.Forms.SystemInformation]::VirtualScreen) $name }
function Shot-Window($win, [string]$name) {
  $r = New-Object System.Drawing.Rectangle ($win.X - 24), ($win.Y - 24), ($win.W + 48), ($win.H + 48)
  $r.Intersect([System.Windows.Forms.SystemInformation]::VirtualScreen)
  Save-Area $r $name
}
function Lnk([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return 'NOT THERE' }
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  $id = (New-Object -ComObject Shell.Application).Namespace((Split-Path $path)).ParseName((Split-Path $path -Leaf)).ExtendedProperty('System.AppUserModel.ID')
  $file = Get-Item -LiteralPath $path
  "target '$($s.TargetPath)' args '$($s.Arguments)' description '$($s.Description)' icon '$($s.IconLocation)' folder '$($s.WorkingDirectory)' id '$id' ($($file.Length) bytes, written $($file.LastWriteTime.ToString('HH:mm:ss.f')))"
}
function Links([string]$when) {
  Say "$when"
  Write-Host "    Start menu: $(Lnk $StartLnk)"
  Write-Host "    desktop:    $(Lnk $DeskLnk)"
}
function Drop([string[]]$paths) { foreach ($p in $paths) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue } }
function Stop-Gui {
  Get-Process Gui -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  [void](Until { -not (Get-Process Gui -ErrorAction SilentlyContinue) } 10)
}
function Tree { $f = Get-ChildItem -LiteralPath $Inst -Recurse -File -Force -ErrorAction SilentlyContinue; "$(@($f).Count) files, $([math]::Round((($f | Measure-Object Length -Sum).Sum) / 1MB, 1)) MB" }
function Remove-Gui {
  Stop-Gui
  $un = Join-Path $Inst 'Uninstall Gui.exe'
  if (Test-Path -LiteralPath $un) {
    Start-Process -Wait -FilePath $un -ArgumentList '/S'
    [void](Until { -not (Test-Path -LiteralPath $Exe) } 60)
    Start-Sleep -Seconds 1
  }
  Drop $StartLnk, $DeskLnk
}
function Install-Fresh([string]$setup) {
  Remove-Gui
  $t = Get-Date
  Start-Process -Wait -FilePath $setup -ArgumentList '/S'
  Say "fresh install of $(Split-Path (Split-Path $setup) -Leaf)'s with /S took $([math]::Round(((Get-Date) - $t).TotalSeconds, 1)) s: $(Tree); Gui running: $([bool](Get-Process Gui -ErrorAction SilentlyContinue))"
  Links 'after the fresh install'
}
function New-Data {
  $dir = Join-Path $Temp ("gui-probe-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory $dir | Out-Null
  [IO.File]::WriteAllText((Join-Path $dir 'prefs.json'), '{"crashReports":false}')
  $dir
}
# With its own data folder, so nothing is shared between the starts.
function Start-Gui { Start-Process -PassThru -FilePath $Exe -ArgumentList "--user-data-dir=$(New-Data)" }
# As a click in the Start menu's or desktop's folder does: Explorer opens it.
function Open-Shortcut([string]$path) { [void][Diagnostics.Process]::Start('explorer.exe', "`"$path`"") }
function Show-Dialog($win, [string]$name) {
  Say "a dialog: $win"
  foreach ($line in [Probe.Native]::Says($win.Handle)) { Write-Host "    $line" }
  Shot $name
  Shot-Window $win "$name-window"
}
function Press-Enter($win) {
  [void][Probe.Native]::SetForegroundWindow($win.Handle)
  Start-Sleep -Milliseconds 400
  if ([Probe.Native]::GetForegroundWindow() -eq $win.Handle) { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); Say 'pressed Enter' }
  else { [Probe.Native]::ClickDefault($win.Handle); Say 'clicked its default button (it was not in front)' }
}
function Run-Setup {
  param([string]$Name, [string]$With = $Setup, [string[]]$Arguments = @(), [scriptblock]$During, [scriptblock]$Spawn, [double]$After = 5, [int]$Limit = 300)
  Section "$Name   [$(Split-Path (Split-Path $With) -Leaf)'s installer] $Arguments"
  $script:W = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp
  $W.Start()
  Start-Sleep -Milliseconds 200
  $id = [uint32]$(if ($Spawn) { & $Spawn } else { & node (Join-Path $PSScriptRoot 'spawn.cjs') $With @Arguments })
  $script:P = New-Object Probe.Handle $id
  $W.Zero($P.Started)
  if ($During) { try { & $During } catch { Say "the script stopped: $_ $($_.ScriptStackTrace)" } }
  $ended = $P.Wait($Limit * 1000)
  if (-not $ended) {
    Say "still running after $Limit s; its windows:"
    foreach ($each in [Probe.Native]::AllOf($id)) { Write-Host "    $each" }
    Shot "$Name-stuck"
    Stop-Process -Id $id -Force
  }
  Start-Sleep -Milliseconds ([int]($After * 1000))
  $W.Stop()
  foreach ($line in $W.Report()) { Write-Host $line }
  @($W.Header()) + $W.Samples | Set-Content -Encoding UTF8 (Join-Path $out "$Build-$Name.csv")
  Say "exit code $(if ($ended) { $P.ExitCode() } else { '-' }); $(Tree); Gui running: $([bool](Get-Process Gui -ErrorAction SilentlyContinue))"
  Links "after $Name"
}
# Pictures while it runs: the first look at its window, then one every few seconds.
$every = 3
$pictures = {
  $next = 0.4; $first = $true
  while (-not $P.Wait(0)) {
    $win = $W.SetupWindows | Select-Object -First 1
    if ($win -and $first) {
      $first = $false
      Say "its window at +$([math]::Round($W.Now(), 2)) s; every window of the installer:"
      foreach ($each in [Probe.Native]::AllOf($P.Pid)) { Write-Host "    $each" }
      foreach ($line in [Probe.Native]::Says($win.Handle)) { Write-Host "    says $line" }
      $seen = Get-Process -Id $P.Pid -ErrorAction SilentlyContinue
      Write-Host "    Get-Process sees window $($seen.MainWindowHandle) '$($seen.MainWindowTitle)'"
      Start-Sleep -Milliseconds 250
      Shot-Window $win "$Name-first"
    }
    if ($W.Now() -ge $next) {
      Shot ('{0}-at-{1:00}s' -f $Name, $W.Now())
      if ($win) { Shot-Window $win ('{0}-window-at-{1:00}s' -f $Name, $W.Now()) }
      $next += $every
    }
    Start-Sleep -Milliseconds 40
  }
}

Say "Windows $([Environment]::OSVersion.Version), $((Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors) processors, screen $([System.Windows.Forms.SystemInformation]::VirtualScreen)"
function Defender {
  try { $mp = Get-MpComputerStatus; "mode '$($mp.AMRunningMode)', real-time protection $($mp.RealTimeProtectionEnabled), behaviour $($mp.BehaviorMonitorEnabled); excluded: $((Get-MpPreference).ExclusionPath -join ', ')" }
  catch { "not there: $_" }
}
Say "Defender: $(Defender)"
# Windows' link tracking finds a file a shortcut points at after it was moved. On by default on people's PCs.
$trk = Get-Service TrkWks -ErrorAction SilentlyContinue
Say "link tracking service: $($trk.Status), starts $($trk.StartType)"
if ($trk -and $trk.Status -ne 'Running') {
  Set-Service TrkWks -StartupType Automatic; Start-Service TrkWks
  Say "link tracking service now: $((Get-Service TrkWks).Status)"
}

function At { "+$([math]::Round($W.Now(), 2)) s" }
# Windows' box about a shortcut, and what the taskbar shows; not the runner's own dialogs
function Box($watch) { $watch.Boxes | Where-Object { $_.Title -notmatch '^(System Properties|Performance Options)$' } | Select-Object -First 1 }
function Close-Boxes($watch) { foreach ($b in @($watch.Boxes)) { if ($b) { [Probe.Native]::Close($b.Handle) } } }
# Opens a shortcut when no installer runs: what does a person get?
function Try-Shortcut([string]$path, [string]$called, [string]$picture) {
  if (-not (Test-Path -LiteralPath $path)) { Say "opening the $called shortcut: it isn't there"; return }
  $watch = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp; $watch.Start()
  Open-Shortcut $path
  [void](Until { $watch.GuiWindows.Count -gt 0 -or (Box $watch) } 25)
  Start-Sleep -Milliseconds 700
  $box = Box $watch
  Say "opening the $called shortcut: $(if ($watch.GuiWindows.Count) { 'Gui opens' } elseif ($box) { "no Gui, but a box: $box" } else { 'nothing happens' })"
  if ($box -and $picture) { Show-Dialog $box $picture }
  Close-Boxes $watch; $watch.Stop(); Stop-Gui
}
function Try-Both([string]$picture) { Try-Shortcut $StartLnk 'Start menu' $picture; Try-Shortcut $DeskLnk 'desktop' }
# Opens both shortcuts at the start of the gap, while the old Gui.exe is still in a temporary folder
$early = {
  while ([IO.File]::Exists($Exe)) { [Threading.Thread]::Sleep(1) }
  Open-Shortcut $DeskLnk; Open-Shortcut $StartLnk
  Say "opened both shortcuts at $(At)"
  Start-Sleep -Milliseconds 2500
  Close-Boxes $W
  Links 'meanwhile'
}
function Keep-Links([string]$folder) { New-Item -ItemType Directory -Force $folder | Out-Null; Copy-Item -LiteralPath $StartLnk (Join-Path $folder 'start.lnk') -Force; Copy-Item -LiteralPath $DeskLnk (Join-Path $folder 'desktop.lnk') -Force }
function Put-Links([string]$folder) { Copy-Item (Join-Path $folder 'start.lnk') $StartLnk -Force; Copy-Item (Join-Path $folder 'desktop.lnk') $DeskLnk -Force }
function Defender-On {
  try {
    foreach ($path in (Get-MpPreference).ExclusionPath) { Remove-MpPreference -ExclusionPath $path }
    Set-MpPreference -DisableRealtimeMonitoring $false
    Set-MpPreference -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableScriptScanning $false
  } catch { Say "couldn't turn Defender on: $_" }
  try { [void](Until { (Get-MpComputerStatus).RealTimeProtectionEnabled } 60) } catch { }
  Say "Defender now: $(Defender)"
}

switch ($Group) {
  'defender-on' { Defender-On }
  'timeline' {
    Install-Fresh $MainSetup
    Run-Setup 'quit-1' -Arguments '--updated', '/S' -During $pictures
    Run-Setup 'quit-2' -Arguments '--updated', '/S'
    Run-Setup 'quit-3' -Arguments '--updated', '/S'
    # Right after a real Gui has quit
    $g = Start-Gui
    [void](Until { $g.Refresh(); $g.MainWindowHandle -ne 0 } 60)
    Start-Sleep -Seconds 4
    & taskkill.exe /PID $g.Id | Out-Host
    [void]$g.WaitForExit(30000)
    Run-Setup 'right-after-gui' -Arguments '--updated', '/S'
  }
  'defender' {
    Install-Fresh $MainSetup
    try {
      foreach ($p in (Get-MpPreference).ExclusionPath) { Remove-MpPreference -ExclusionPath $p }
      Set-MpPreference -DisableRealtimeMonitoring $false
      Set-MpPreference -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableScriptScanning $false
    } catch { Say "couldn't turn Defender on: $_" }
    try { [void](Until { (Get-MpComputerStatus).RealTimeProtectionEnabled } 60) } catch { }
    Say "Defender now: $(Defender)"
    Run-Setup 'defender-1' -Arguments '--updated', '/S' -During $pictures
    Run-Setup 'defender-2' -Arguments '--updated', '/S'
  }
  'reopen' {
    Install-Fresh $MainSetup
    foreach ($delay in 0.3, 1, 2) {
      Run-Setup "reopen-$delay" -Arguments '--updated', '/S' -During {
        [void](Until { $W.Now() -ge $delay } 20)
        [void](Start-Gui)
        Say "started Gui.exe at +$([math]::Round($W.Now(), 2)) s"
        if (Until { $W.GuiWindows.Count -gt 0 -or $P.Wait(0) } 20) { Say "Gui's window at +$([math]::Round($W.Now(), 2)) s"; Shot "$Name-gui"; Start-Sleep -Milliseconds 700; Shot "$Name-gui-later" }
        if (Until { -not $W.GuiRunning } 30) { Say "Gui is no longer running at +$([math]::Round($W.Now(), 2)) s"; Shot "$Name-closed" } else { Say 'Gui is still running' }
        # Then again, from the shortcut, as the report does
        if (-not $P.Wait(0)) {
          [void](Until { -not $W.ExeThere } 30)
          Open-Shortcut $StartLnk
          Say "opened the Start menu shortcut at +$([math]::Round($W.Now(), 2)) s"
          if (Until { $W.Boxes.Count -gt 0 } 20) { Start-Sleep -Milliseconds 600; Show-Dialog $W.Boxes[0] "$Name-box"; Press-Enter $W.Boxes[0] }
          Start-Sleep -Seconds 1
          Say "the Start menu shortcut is there: $(Test-Path -LiteralPath $StartLnk)"
        }
      }
      Stop-Gui
    }
  }
  'shortcut' {
    # Later in the gap: the old version is gone for good, the new one is still being unpacked
    Install-Fresh $MainSetup
    Run-Setup 'late' -Arguments '--updated', '/S' -During {
      [void](Until { -not $W.ExeThere } 60)
      [void](Until { -not $W.OldUninstaller } 60)
      Open-Shortcut $StartLnk
      Say "opened the Start menu shortcut at +$([math]::Round($W.Now(), 2)) s"
      if (Until { $W.Boxes.Count -gt 0 } 20) { Start-Sleep -Milliseconds 600; Show-Dialog $W.Boxes[0] "$Name-box"; Press-Enter $W.Boxes[0] } else { Say 'no dialog'; Shot "$Name-nothing" }
      [void](Until { $W.Boxes.Count -eq 0 } 5)
      Start-Sleep -Milliseconds 500
      Say "after that the Start menu shortcut is there: $(Test-Path -LiteralPath $StartLnk)"
      Shot "$Name-after-enter"
    }
    # At the start of the gap: the old Gui.exe still exists, in a temporary folder, where link tracking may find it
    Install-Fresh $MainSetup
    Run-Setup 'early' -Arguments '--updated', '/S' -After 12 -During {
      while ([IO.File]::Exists($Exe)) { [Threading.Thread]::Sleep(1) }
      Open-Shortcut $DeskLnk
      Say "opened the desktop shortcut at +$([math]::Round($W.Now(), 2)) s; old version in temp still running its removal: $($W.OldUninstaller)"
      Start-Sleep -Milliseconds 900; Shot "$Name-1"
      Say "desktop shortcut now: $(Lnk $DeskLnk)"
      if (Until { $W.Boxes.Count -gt 0 } 6) { Show-Dialog $W.Boxes[0] "$Name-box"; [Probe.Native]::Close($W.Boxes[0].Handle); Say 'closed it without choosing' }
      Shot "$Name-2"
      Say "desktop shortcut now: $(Lnk $DeskLnk)"
    }
    Stop-Gui
    # Does each shortcut still open Gui after that?
    foreach ($l in $DeskLnk, $StartLnk) {
      if (Test-Path -LiteralPath $l) {
        Open-Shortcut $l
        $w2 = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp; $w2.Start()
        [void](Until { $w2.GuiWindows.Count -gt 0 -or $w2.Boxes.Count -gt 0 } 25)
        Start-Sleep -Milliseconds 500
        Say "opening $l afterwards: Gui's windows $($w2.GuiWindows.Count), dialogs $($w2.Boxes.Count)"
        if ($w2.Boxes.Count -gt 0) { Show-Dialog $w2.Boxes[0] "early-after-box"; [Probe.Native]::Close($w2.Boxes[0].Handle) }
        $w2.Stop(); Stop-Gui
      }
    }
    # The way the Start menu itself opens an app
    Install-Fresh $MainSetup
    Run-Setup 'start-menu-app' -Arguments '--updated', '/S' -During {
      [void](Until { -not $W.ExeThere } 60)
      [void](Until { -not $W.OldUninstaller } 60)
      Open-Shortcut 'shell:AppsFolder\dev.gui.app'
      Say "opened the app from the Start menu's list at +$([math]::Round($W.Now(), 2)) s"
      if (Until { $W.Boxes.Count -gt 0 } 15) { Start-Sleep -Milliseconds 600; Show-Dialog $W.Boxes[0] "$Name-box"; Press-Enter $W.Boxes[0] } else { Say 'no dialog' }
      Start-Sleep -Milliseconds 800
      Shot "$Name-after"
      Say "the Start menu shortcut is there: $(Test-Path -LiteralPath $StartLnk)"
    }
  }
  'hand' {
    Install-Fresh $Setup
    Drop $StartLnk, $DeskLnk; Links 'deleted both'
    Run-Setup 'by-hand' -After 8 -During $pictures
    Stop-Gui
    Drop $StartLnk, $DeskLnk; Links 'deleted both'
    Run-Setup 'by-hand-silent' -Arguments '/S'
    Stop-Gui
  }
  'flags' {
    Install-Fresh $Setup
    Run-Setup 'restart-to-update' -Arguments '--updated', '--force-run' -After 8 -During $pictures
    Stop-Gui
    Run-Setup 'plain-silent' -Arguments '/S' -After 8
    Stop-Gui
    Drop $DeskLnk, $StartLnk; Links 'deleted both before the update'
    Run-Setup 'both-gone-before' -Arguments '--updated', '/S' -After 8
    Stop-Gui
  }
  'deleted' {
    # What people have today, updated by this build's installer, with both shortcuts deleted in the gap
    Install-Fresh $MainSetup
    Run-Setup 'deleted-during' -Arguments '--updated', '/S' -After 8 -During {
      [void](Until { -not $W.ExeThere } 60)
      Drop $StartLnk, $DeskLnk
      Say "deleted both shortcuts at +$([math]::Round($W.Now(), 2)) s"
    }
    Stop-Gui
    # The setup opened by hand while an update runs
    Install-Fresh $MainSetup
    Run-Setup 'second-setup' -Arguments '--updated', '/S' -During {
      [void](Until { -not $W.ExeThere } 60)
      $second = Start-Process -PassThru -FilePath $Setup; $null = $second.Handle
      Say "opened the setup by hand at +$([math]::Round($W.Now(), 2)) s"
      if ($second.WaitForExit(20000)) { Say "it ended with $($second.ExitCode) at +$([math]::Round($W.Now(), 2)) s" } else { Say 'it is still running' }
      Shot "$Name-after"
    }
    Stop-Gui
  }
  'copying' {
    # Gui.exe is back before the rest of it is: what does somebody get who opens it then?
    Install-Fresh $MainSetup
    Run-Setup 'open-while-copying' -Arguments '--updated', '/S' -After 12 -During {
      [void](Until { -not $W.ExeThere } 60)
      while (-not [IO.File]::Exists($Exe)) { [Threading.Thread]::Sleep(2) }
      $g = $null; $tries = 0
      while (-not $g -and -not $P.Wait(0)) { $tries++; try { $g = Start-Gui } catch { Start-Sleep -Milliseconds 200 } }
      Say "Gui.exe started at $(At), on try $tries"
      $next = $W.Now() + 1.5; $asked = 0
      while (-not $P.Wait(0) -and $W.Now() -lt 200) {
        if ($W.Now() -ge $next) {
          Shot ('{0}-at-{1:00}s' -f $Name, $W.Now()); $next += 4
          Say "$(At): the started Gui.exe $(if ($g -and $g.HasExited) { "has ended with $($g.ExitCode)" } else { 'is running' })"
          foreach ($b in @($W.Boxes) + @($W.SetupWindows) + @($W.GuiWindows)) {
            if ($b -and $b.Title -notmatch '^(System Properties|Performance Options)$') { Write-Host "    shown: $b"; foreach ($line in [Probe.Native]::Says($b.Handle)) { Write-Host "      $line" } }
          }
          $ask = $W.SetupWindows | Where-Object { ([Probe.Native]::Says($_.Handle) -join ' ') -match 'Retry' } | Select-Object -First 1
          if ($ask) { $asked++; if ($asked -ge 2) { Stop-Gui; [Probe.Native]::ClickDefault($ask.Handle); Say 'closed Gui, then pressed the default button'; $asked = 0 } }
        }
        Start-Sleep -Milliseconds 100
      }
    }
    foreach ($b in @($W.Boxes) + @($W.GuiWindows)) { if ($b -and $b.Title -notmatch '^(System Properties|Performance Options)$') { Say "still shown: $b"; foreach ($line in [Probe.Native]::Says($b.Handle)) { Write-Host "      $line" } } }
    Shot "open-while-copying-after"
    Stop-Gui
    Try-Shortcut $StartLnk 'Start menu' 'open-while-copying-shortcut'
  }
  'damaged' {
    # What an update by main's installer leaves when both shortcuts are opened at the start of the gap
    Install-Fresh $MainSetup
    Run-Setup 'opened-early' -With $MainSetup -Arguments '--updated', '/S' -During $early
    Stop-Gui
    $kept = Join-Path $Temp 'gui-probe-links'; Keep-Links $kept
    Try-Both 'opened-early-box'
    # What this build's installer makes of such shortcuts: with the next update, Restart to Update, and by hand
    foreach ($run in @(@('next-update', '--updated', '/S'), @('next-restart-to-update', '--updated', '--force-run'), @('next-by-hand'), @('next-by-hand-silent', '/S'))) {
      Put-Links $kept
      Run-Setup $run[0] -Arguments @($run | Select-Object -Skip 1) -After 9
      foreach ($b in @($W.Boxes)) { if ($b -and $b.Title -notmatch '^(System Properties|Performance Options)$') { Show-Dialog $b "$($run[0])-box" } }
      Close-Boxes $W; Stop-Gui
      Try-Both
    }
    # And opened at the start of this build's own gap
    if ($Build -ne 'main') {
      Run-Setup 'opened-early-here' -Arguments '--updated', '/S' -During $early
      Stop-Gui; Try-Both
      # Somebody's own changes to a shortcut
      foreach ($l in $StartLnk, $DeskLnk) { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($l); $s.Arguments = '--disable-gpu'; $s.Hotkey = 'CTRL+ALT+G'; $s.Save() }
      Links 'somebody added --disable-gpu and a hotkey to both'
      Run-Setup 'own-changes' -Arguments '--updated', '/S'
      Say "hotkeys: '$((New-Object -ComObject WScript.Shell).CreateShortcut($StartLnk).Hotkey)' and '$((New-Object -ComObject WScript.Shell).CreateShortcut($DeskLnk).Hotkey)'"
    }
  }
  'pictures' {
    Install-Fresh $MainSetup
    (New-Object -ComObject Shell.Application).MinimizeAll(); Start-Sleep -Seconds 1
    Run-Setup 'update' -Arguments '--updated', '/S' -During $pictures
    Defender-On
    $every = 6
    Run-Setup 'update-defender' -Arguments '--updated', '/S' -During $pictures
    Try-Both
  }
  'later' {
    # The box stays open until the update is done, and then somebody presses Yes
    Install-Fresh $MainSetup
    Run-Setup 'box-left-open' -Arguments '--updated', '/S' -After 3 -During {
      [void](Until { -not $W.ExeThere } 60); [void](Until { -not $W.OldUninstaller } 60)
      Open-Shortcut $DeskLnk
      Say "opened the desktop shortcut at $(At)"
      if (Until { Box $W } 20) { Start-Sleep -Milliseconds 600; Say "the box: $(Box $W)"; Shot "$Name-1" } else { Say 'no box' }
    }
    $watch = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp; $watch.Start()
    [void](Until { Box $watch } 3)
    $box = Box $watch
    Say "after the update, still shown: $box"; Shot 'box-left-open-2'
    if ($box) { Press-Enter $box; Start-Sleep -Milliseconds 1500 }
    $watch.Stop(); Links 'after pressing Yes'
    Run-Setup 'next-update' -Arguments '--updated', '/S'
    Run-Setup 'then-by-hand' -Arguments '/S'
    Stop-Gui

    # The PC is shut down while the update runs
    Run-Setup 'shutdown' -Arguments '--updated', '/S' -During {
      [void](Until { -not $W.ExeThere } 60); [void](Until { -not $W.OldUninstaller } 60); Start-Sleep -Seconds 1
      Say "at $(At) Windows wants to shut down and asks each window of the installer whether it may:"
      $answers = @([Probe.Native]::AskShutdown($P.Pid))
      if (-not $answers.Count) { Write-Host '    it has none' }
      foreach ($line in $answers) { Write-Host "    $line" }
      Stop-Process -Id $P.Pid -Force
      Say "ended it at $(At), as a shutdown does that nothing holds up"
    }
    Try-Both 'shutdown-box'
    Say "left behind: $(Tree); uninstaller there: $(Test-Path -LiteralPath (Join-Path $Inst 'Uninstall Gui.exe'))"
    Run-Setup 'by-hand-after-shutdown' -After 9
    Stop-Gui; Try-Both
  }
  'focus' {
    # Somebody quits Gui and goes on in another window: does the installer's window take their typing?
    Install-Fresh $MainSetup
    Add-Type -Path (Join-Path $PSScriptRoot 'Forms.cs') -ReferencedAssemblies System.Windows.Forms, System.Drawing
    $standin = Join-Path $Temp 'standin.exe'
    Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'StandIn.cs'))) -ReferencedAssemblies System.Windows.Forms, System.Drawing -OutputType WindowsApplication -OutputAssembly $standin
    Say "a background program may come to the front $([Probe.Native]::ForegroundLock()) ms after somebody's last input"
    foreach ($how in 'typing', 'reading', 'desktop') {
      $script:typed = 0; $editor = $null
      (New-Object -ComObject Shell.Application).MinimizeAll(); Start-Sleep -Milliseconds 800
      if ($how -ne 'desktop') {
        $editor = New-Object Probe.Editor
        [void][Probe.Native]::SetForegroundWindow($editor.Window); Start-Sleep -Milliseconds 300
        Say "in front: $([Probe.Native]::Front()); set that time to 200000 ms, as on a person's PC: $([Probe.Native]::SetForegroundLock(200000)); it is $([Probe.Native]::ForegroundLock())"
      }
      Run-Setup "quit-then-$how" -Spawn {
        $file = Join-Path $Temp "standin-$how.txt"
        $app = Start-Process -PassThru -FilePath $standin -ArgumentList "`"$Setup`"", "`"$file`""
        [void](Until { $app.Refresh(); $app.MainWindowHandle -ne 0 } 10)
        if (-not (Until { [Probe.Native]::GetForegroundWindow() -eq $app.MainWindowHandle } 3)) { [Probe.Native]::Key(0x87); [void][Probe.Native]::SetForegroundWindow($app.MainWindowHandle); Start-Sleep -Milliseconds 300 }
        Say "in front, before Alt+F4: $([Probe.Native]::Front())"
        Shot "quit-then-$how-before"
        [Probe.Native]::Chord(0x12, 0x73)
        if ($how -eq 'typing') { [void](Until { if (-not [IO.File]::Exists($file)) { [Probe.Native]::Key(0x41 + $script:typed % 26); $script:typed++; Start-Sleep -Milliseconds 90 }; [IO.File]::Exists($file) } 15) }
        else { [void](Until { [IO.File]::Exists($file) } 15) }
        [IO.File]::ReadAllText($file)
      } -During {
        $next = 1.5
        while ($W.Now() -lt 13 -and -not $P.Wait(0)) {
          if ($how -eq 'typing') { [Probe.Native]::Key(0x41 + $script:typed % 26); $script:typed++; Start-Sleep -Milliseconds 90 } else { Start-Sleep -Milliseconds 50 }
          if ($W.Now() -ge $next) { Shot ('{0}-at-{1:00}s' -f $Name, $W.Now()); $next += 4 }
        }
        if ($how -eq 'typing') { Start-Sleep -Milliseconds 300; Say "typed $($script:typed) letters, $($editor.Text.Length) arrived in the editor" }
        Say "in front at $(At): $([Probe.Native]::Front())"
      }
      if ($editor) { $editor.Close() }
    }
  }
  'pinned' {
    # A taskbar icon is a shortcut too. Pinned as an administrator does it: with a layout file that Explorer reads as it starts
    Install-Fresh $MainSetup
    $pin = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Gui.lnk'
    $layout = 'C:\taskbar.xml'
    @'
<?xml version="1.0" encoding="utf-8"?>
<LayoutModificationTemplate xmlns="http://schemas.microsoft.com/Start/2014/LayoutModification" xmlns:defaultlayout="http://schemas.microsoft.com/Start/2014/FullDefaultLayout" xmlns:start="http://schemas.microsoft.com/Start/2014/StartLayout" xmlns:taskbar="http://schemas.microsoft.com/Start/2014/TaskbarLayout" Version="1">
  <CustomTaskbarLayoutCollection PinListPlacement="Replace">
    <defaultlayout:TaskbarLayout>
      <taskbar:TaskbarPinList>
        <taskbar:DesktopApp DesktopApplicationLinkPath="%APPDATA%\Microsoft\Windows\Start Menu\Programs\Gui.lnk" />
      </taskbar:TaskbarPinList>
    </defaultlayout:TaskbarLayout>
  </CustomTaskbarLayoutCollection>
</LayoutModificationTemplate>
'@ | Set-Content -Encoding UTF8 $layout
    foreach ($hive in 'HKLM', 'HKCU') {
      $key = "${hive}:\Software\Policies\Microsoft\Windows\Explorer"
      if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
      New-ItemProperty -Path $key -Name LockedStartLayout -PropertyType DWord -Value 1 -Force | Out-Null
      New-ItemProperty -Path $key -Name StartLayoutFile -PropertyType ExpandString -Value $layout -Force | Out-Null
    }
    Stop-Process -Name explorer -Force
    if (-not (Until { Get-Process explorer -ErrorAction SilentlyContinue } 10)) { Start-Process explorer.exe }
    $made = Until { Test-Path -LiteralPath $pin } 60
    Start-Sleep -Seconds 4
    Shot 'pinned'
    Say "pinned: $made; in that folder: $((Get-ChildItem (Split-Path $pin) -Force -ErrorAction SilentlyContinue | ForEach-Object Name) -join ', ')"
    if ($made) {
      Write-Host "    pin: $(Lnk $pin)"
      function Press-Pin { [Probe.Native]::Chord(0x5B, 0x31) }
      Press-Pin
      $watch = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp; $watch.Start()
      Say "Windows key + 1 opens it: $(Until { $watch.GuiWindows.Count -gt 0 } 25)"; Start-Sleep -Seconds 1; Shot 'pinned-opens'
      $watch.Stop(); Stop-Gui; Start-Sleep -Seconds 1
      Run-Setup 'pin-late' -Arguments '--updated', '/S' -During {
        [void](Until { -not $W.ExeThere } 60); [void](Until { -not $W.OldUninstaller } 60)
        Press-Pin; Say "pressed it at $(At)"
        if (Until { Box $W } 12) { Start-Sleep -Milliseconds 600; Show-Dialog (Box $W) "$Name-box"; [Probe.Native]::Close((Box $W).Handle) } else { Say "no box; in front: $([Probe.Native]::Front())"; Shot "$Name-nothing" }
        Say "pin now: $(Lnk $pin)"
      }
      Say "pin after: $(Lnk $pin)"
      Run-Setup 'pin-early' -Arguments '--updated', '/S' -During {
        while ([IO.File]::Exists($Exe)) { [Threading.Thread]::Sleep(1) }
        Press-Pin; Say "pressed it at $(At)"
        Start-Sleep -Milliseconds 2500; Shot "$Name-1"
        if (Box $W) { Show-Dialog (Box $W) "$Name-box"; [Probe.Native]::Close((Box $W).Handle) }
        Say "pin now: $(Lnk $pin)"
      }
      Say "pin after: $(Lnk $pin)"
      Stop-Gui
      Press-Pin
      $watch = New-Object Probe.Watcher $Inst, $StartLnk, $DeskLnk, $Temp; $watch.Start()
      [void](Until { $watch.GuiWindows.Count -gt 0 -or (Box $watch) } 25); Start-Sleep -Milliseconds 700
      Say "pressed after the update: $(if ($watch.GuiWindows.Count) { 'Gui opens' } elseif (Box $watch) { 'a box' } else { 'nothing happens' })"; Shot 'pin-after'
      if (Box $watch) { Show-Dialog (Box $watch) 'pin-after-box' }
      $watch.Stop(); Stop-Gui
      Say "pin at the end: $(Lnk $pin)"
    }
  }
}
Say 'done'
