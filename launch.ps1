# MLPTCG launcher.
#   -Mode app      open in its own app window (Edge app mode: no tabs or address bar)
#   -Mode browser  open in your normal web browser
#   -Mode background  only start the server (used by "Start when Windows starts")
# Starts the local AI (Ollama) and the MLPTCG server in the background if they aren't running.
# In app mode, closing the window also stops the server, if this launcher started it.
param([ValidateSet("app", "browser", "background")][string]$Mode = "app")
$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 8765
$cfg = Join-Path $root "config.json"
if (Test-Path $cfg) { try { $p = (Get-Content $cfg -Raw | ConvertFrom-Json).port; if ($p) { $port = [int]$p } } catch {} }
$url = "http://localhost:$port/"

# Check 127.0.0.1 directly: "localhost" tries IPv6 first, which the server doesn't listen on, and times out.
function Test-Up { try { return (Invoke-WebRequest "http://127.0.0.1:$port/api/status" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { return $false } }

$started = $null
if (-not (Test-Up)) {
  $ollama = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
  if ((Test-Path $ollama) -and -not (Get-Process ollama -ErrorAction SilentlyContinue)) {
    Start-Process $ollama -ArgumentList "serve" -WindowStyle Hidden
  }
  $py = Join-Path $root "runtime\pythonw.exe"   # the private Python that MLPTCG-Setup.exe installs
  if (-not (Test-Path $py)) { $py = Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\pythonw.exe" }
  if (-not (Test-Path $py)) { $py = "pythonw.exe" }
  # Check for a newer version and install it before the server starts (see server\updater.py; at most ~30 s offline).
  Start-Process $py -ArgumentList "`"$root\server\updater.py`" --launch" -WorkingDirectory $root -WindowStyle Hidden -Wait
  $started = Start-Process $py -ArgumentList "`"$root\server\app.py`"" -WorkingDirectory $root -WindowStyle Hidden -PassThru
  for ($i = 0; $i -lt 40 -and -not (Test-Up); $i++) { Start-Sleep -Milliseconds 500 }
  if (-not (Test-Up)) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("MLPTCG's server didn't start. See server.log in $root for details.", "MLPTCG") | Out-Null
    exit 1
  }
}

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
