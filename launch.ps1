# MLPTCG launcher.
#   -Mode app      open in its own app window (Edge app mode: no tabs or address bar)
#   -Mode browser  open in your normal web browser
#   -Mode background  only start the server (used by "Start when Windows starts")
# Starts the local AI (Ollama) and the MLPTCG server in the background if they aren't running.
# In app mode, closing the window also stops the server, if this launcher started it.
param([ValidateSet("app", "browser", "background")][string]$Mode = "app")
$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg = Join-Path $root "config.json"
$log = Join-Path $root "server.log"

# The port is read again while waiting: the server moves to a free one if another program has 8765.
function Get-Port {
  $p = 8765
  if (Test-Path $cfg) { try { $v = (Get-Content $cfg -Raw | ConvertFrom-Json).port; if ($v) { $p = [int]$v } } catch {} }
  return $p
}

# Is MLPTCG answering? Ask 127.0.0.1 directly ("localhost" tries IPv6 first, which the server doesn't listen on) and
# never through a proxy (a system proxy without a local exception would make a running server look down).
function Test-Up {
  try {
    $r = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$(Get-Port)/api/status")
    $r.Proxy = $null; $r.Timeout = 3000; $r.ReadWriteTimeout = 3000
    $resp = $r.GetResponse(); $ok = [int]$resp.StatusCode -eq 200; $resp.Close(); return $ok
  } catch { return $false }
}

# Only one launcher starts the server at a time (for example "Start when Windows starts" and opening the app at once);
# the other waits for it and then just opens the window.
$mutex = New-Object System.Threading.Mutex($false, "Local\MLPTCG-launcher")
try { [void]$mutex.WaitOne(180000) } catch [System.Threading.AbandonedMutexException] {}
function Unlock-Launcher { try { $mutex.ReleaseMutex() } catch {} }

$started = $null
if (-not (Test-Up)) {
  $ollama = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
  if ((Test-Path $ollama) -and -not (Get-Process ollama -ErrorAction SilentlyContinue)) {
    Start-Process $ollama -ArgumentList "serve" -WindowStyle Hidden
  }
  $py = Join-Path $root "runtime\pythonw.exe"   # the private Python that MLPTCG-Setup.exe installs
  if (-not (Test-Path $py)) { $py = Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\pythonw.exe" }
  if (-not (Test-Path $py)) { $py = "pythonw.exe" }
  # Check for a newer version and install it before the server starts (see server\updater.py; about 30 s at most
  # offline). If it ever hangs, stop waiting after 2 minutes and start the version that's here.
  $upd = Start-Process $py -ArgumentList "`"$root\server\updater.py`" --launch" -WorkingDirectory $root -WindowStyle Hidden -PassThru
  if ($upd -and -not $upd.WaitForExit(120000)) { Stop-Process -Id $upd.Id -Force }
  $logStart = 0; if (Test-Path $log) { $logStart = (Get-Item $log).Length }
  $started = Start-Process $py -ArgumentList "`"$root\server\app.py`"" -WorkingDirectory $root -WindowStyle Hidden -PassThru
  # Wait up to a minute (a slow PC, or antivirus checking new files after an update, can take a while). Stop early if
  # the server quits: either it found MLPTCG already running (then Test-Up passes) or it hit an error.
  for ($i = 0; $i -lt 120 -and -not (Test-Up); $i++) {
    if (-not $started -or $started.HasExited) { Start-Sleep -Milliseconds 500; break }
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-Up)) {
    Unlock-Launcher
    # Show what the server wrote this time, so the error can be read (and sent to whoever helps) without digging.
    $detail = ""
    if (Test-Path $log) {
      try {
        $fs = [System.IO.File]::Open($log, "Open", "Read", "ReadWrite")
        if ($logStart -le $fs.Length) { [void]$fs.Seek($logStart, "Begin") }
        $txt = (New-Object System.IO.StreamReader($fs)).ReadToEnd(); $fs.Close()
        $lines = @($txt -split "`r?`n" | Where-Object { $_.Trim() }) | Select-Object -Last 12
        if ($lines) { $detail = "`n`nWhat it said:`n" + ($lines -join "`n") }
      } catch {}
    }
    Add-Type -AssemblyName PresentationFramework
    $msg = "MLPTCG's server didn't start.$detail`n`nThe full log is server.log in $root.`nOpen it now?"
    if ([System.Windows.MessageBox]::Show($msg, "MLPTCG", "YesNo", "Error") -eq "Yes") { Start-Process notepad.exe -ArgumentList "`"$log`"" }
    exit 1
  }
}
Unlock-Launcher
$url = "http://localhost:$(Get-Port)/"

if ($Mode -eq "background") { exit 0 }
if ($Mode -eq "browser") { Start-Process $url; exit 0 }

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
          "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") |
        Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { Start-Process $url; exit 0 }   # no Edge/Chrome: fall back to the default browser

# A dedicated profile keeps the app window separate from your normal browsing (own window, own taskbar entry).
$profile = Join-Path $env:LOCALAPPDATA "MLPTCG\AppWindow"
New-Item -ItemType Directory -Force $profile | Out-Null
$win = Start-Process $edge -PassThru -ArgumentList @("--app=$url", "--user-data-dir=`"$profile`"", "--window-size=1440,920",
        "--no-first-run", "--no-default-browser-check", "--disable-features=msEdgeSidebarV2,msHubApps")
$win.WaitForExit()
if ($started -and -not $started.HasExited) { Stop-Process -Id $started.Id -Force }
