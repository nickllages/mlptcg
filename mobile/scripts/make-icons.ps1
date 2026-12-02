# Regenerates every launcher icon and splash image in the Android and iOS projects, at the size of
# the placeholder Capacitor created, using the Harmony Deck Lab mark (tilted card with "IV").
Add-Type -AssemblyName PresentationCore, WindowsBase
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$accent = [System.Windows.Media.Color]::FromRgb(0xB8, 0x30, 0x6F)
$deep = [System.Windows.Media.Color]::FromRgb(0x24, 0x1A, 0x2E)

function Draw-Mark($dc, [double]$w, [double]$h, [double]$cardW) {
  $ch = $cardW * 1.38
  $dc.PushTransform((New-Object System.Windows.Media.RotateTransform -8, ($w / 2), ($h / 2)))
  $rect = New-Object System.Windows.Rect (($w - $cardW) / 2), (($h - $ch) / 2), $cardW, $ch
  $dc.DrawRoundedRectangle([System.Windows.Media.Brushes]::White, $null, $rect, $cardW * 0.1, $cardW * 0.1)
  $tf = New-Object System.Windows.Media.Typeface (New-Object System.Windows.Media.FontFamily "Segoe UI Black"), 'Normal', 'Black', 'Normal'
  $ft = New-Object System.Windows.Media.FormattedText "IV", ([Globalization.CultureInfo]::InvariantCulture), 'LeftToRight', $tf, ($cardW * 0.52), (New-Object System.Windows.Media.SolidColorBrush $accent), 1.0
  $dc.DrawText($ft, (New-Object System.Windows.Point (($w - $ft.Width) / 2), (($h - $ft.Height) / 2)))
  $dc.Pop()
}
function Save-Png($dv, [int]$w, [int]$h, [string]$path) {
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap $w, $h, 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $src = $rtb
  if ($path -match "AppIcon") {  # App Store icons must have no transparency
    $src = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap $rtb, ([System.Windows.Media.PixelFormats]::Bgr24), $null, 0
  }
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($src))
  $fs = [IO.File]::Create($path); $enc.Save($fs); $fs.Close()
}
function Make([string]$path, [string]$kind) {
  $img = New-Object System.Windows.Media.Imaging.BitmapImage; $img.BeginInit(); $img.CacheOption = 'OnLoad'; $img.UriSource = [Uri]$path; $img.EndInit()
  $w = $img.PixelWidth; $h = $img.PixelHeight
  $dv = New-Object System.Windows.Media.DrawingVisual; $dc = $dv.RenderOpen()
  $bg = New-Object System.Windows.Media.LinearGradientBrush $accent, $deep, 55
  $full = New-Object System.Windows.Rect 0, 0, $w, $h
  switch ($kind) {
    "foreground" { Draw-Mark $dc $w $h ($w * 0.30) }                                   # adaptive icon: safe zone is the middle 66%
    "round"      { $dc.DrawEllipse($bg, $null, (New-Object System.Windows.Point ($w / 2), ($h / 2)), ($w / 2), ($h / 2)); Draw-Mark $dc $w $h ($w * 0.42) }
    "square"     { $dc.DrawRectangle($bg, $null, $full); Draw-Mark $dc $w $h ($w * 0.46) }
    "legacy"     { $dc.DrawRoundedRectangle($bg, $null, $full, $w * 0.2, $w * 0.2); Draw-Mark $dc $w $h ($w * 0.44) }
    "splash"     { $dc.DrawRectangle($bg, $null, $full); Draw-Mark $dc $w $h ([Math]::Min($w, $h) * 0.16) }
  }
  $dc.Close(); Save-Png $dv $w $h $path
  "{0,-11} {1}x{2} {3}" -f $kind, $w, $h, ($path.Substring($root.Length + 1))
}
$res = Join-Path $root "android\app\src\main\res"
Get-ChildItem $res -Recurse -Filter "ic_launcher_foreground.png" | ForEach-Object { Make $_.FullName "foreground" }
Get-ChildItem $res -Recurse -Filter "ic_launcher_round.png" | ForEach-Object { Make $_.FullName "round" }
Get-ChildItem $res -Recurse -Filter "ic_launcher.png" | ForEach-Object { Make $_.FullName "legacy" }
Get-ChildItem $res -Recurse -Filter "splash.png" | ForEach-Object { Make $_.FullName "splash" }
$xc = Join-Path $root "ios\App\App\Assets.xcassets"
Get-ChildItem "$xc\AppIcon.appiconset" -Filter "*.png" | ForEach-Object { Make $_.FullName "square" }
Get-ChildItem "$xc\Splash.imageset" -Filter "*.png" | ForEach-Object { Make $_.FullName "splash" }
# Adaptive icon background colour
$bgXml = Join-Path $res "values\ic_launcher_background.xml"
if (Test-Path $bgXml) { (Get-Content $bgXml -Raw) -replace '#[0-9A-Fa-f]{6}', '#B8306F' | Set-Content $bgXml -Encoding utf8 }
