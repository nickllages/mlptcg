# Creates an "Android Phone (MLPTCG)" shortcut on the Desktop and in the Start Menu that opens the Android emulator
# (virtual device MLPTCG_Phone), for testing the Android app on this PC.
#   powershell -ExecutionPolicy Bypass -File scripts\create-emulator-shortcut.ps1
# Install the app on the running emulator with:  & "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r mobile\dist\MLPTCG-1.1-test.apk
$emu = Join-Path $env:LOCALAPPDATA "Android\Sdk\emulator\emulator.exe"
if (-not (Test-Path $emu)) { Write-Host "The Android emulator isn't installed."; exit 1 }
$sh = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath("Desktop"), (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"))) {
  $lnk = $sh.CreateShortcut((Join-Path $dir "Android Phone (MLPTCG).lnk"))
  $lnk.TargetPath = $emu
  $lnk.Arguments = "-avd MLPTCG_Phone"
  $lnk.WorkingDirectory = Split-Path $emu
  $lnk.IconLocation = "$emu,0"
  $lnk.Description = "Android emulator for testing the MLPTCG app"
  $lnk.Save()
  Write-Host "Created $(Join-Path $dir 'Android Phone (MLPTCG).lnk')"
}
