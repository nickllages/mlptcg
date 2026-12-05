# Creates the "MLPTCG" shortcut on the Desktop and in the Start Menu.
# It opens the app in its own window and starts the server in the background (see launch.ps1).
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$sh = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath("Desktop"), (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"))
foreach ($dir in $places) {
  $lnk = $sh.CreateShortcut((Join-Path $dir "MLPTCG.lnk"))
  $lnk.TargetPath = Join-Path $env:WINDIR "System32\wscript.exe"
  $lnk.Arguments = "`"$root\MLPTCG.vbs`" app"
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = "$root\web\icons\app.ico,0"
  $lnk.Description = "MLPTCG: My Little Pony TCG deck builder and simulator"
  $lnk.Save()
  Write-Host "Created $(Join-Path $dir 'MLPTCG.lnk')"
}
