# Regenerates every icon and splash image from the MLPTCG mark (the pony head from the website header, white with a
# Harmony-teal mane on the berry-to-plum background): the Android and iOS launcher icons and splash screens (at the size
# of the file already there), the website and phone home-screen icons in web/icons, and the Windows shortcut icon.
Add-Type -AssemblyName PresentationCore, WindowsBase
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$repo = Split-Path -Parent $root
function C($hex) { [System.Windows.Media.Color]::FromRgb([Convert]::ToByte($hex.Substring(1, 2), 16), [Convert]::ToByte($hex.Substring(3, 2), 16), [Convert]::ToByte($hex.Substring(5, 2), 16)) }
$accent = C "#B8306F"; $deep = C "#241A2E"
$white = New-Object System.Windows.Media.SolidColorBrush (C "#FFFFFF")
$mane = New-Object System.Windows.Media.SolidColorBrush (C "#48C7C3")
$eyeB = New-Object System.Windows.Media.SolidColorBrush $deep
$pen = New-Object System.Windows.Media.Pen $eyeB, 1.2; $pen.LineJoin = 'Round'
# The same paths as the logo in web/index.html (64 x 64 box; the neck runs off the bottom edge).
$body = @("M17 63C17 52 15 42 18 33 20 22 27 13 37 12c9-1 15 5 16 13 1 4 6 8 6 13s-4 8-9 8c-4 0-7-1-9 1-3 3-1 10 4 16z", "M31 15c0-5 1-9 3-12 3 3 6 7 7 10z")
$manes = @("M34 12C26 12 17 19 15 30 13 40 12 52 8 62l11 1C18 52 16 42 19 33c2-8 8-15 15-17z", "M36 12c5-1 10 2 11 7-4-2-8-1-11 2 0-3-1-6 0-9z")

# Draws the pony $size pixels tall, centred across $w, with the bottom of its box at $bottom.
function Draw-Pony($dc, [double]$w, [double]$bottom, [double]$size) {
  $k = $size / 64
  $tg = New-Object System.Windows.Media.TransformGroup
  $tg.Children.Add((New-Object System.Windows.Media.ScaleTransform $k, $k))
  $tg.Children.Add((New-Object System.Windows.Media.TranslateTransform ($w / 2 - 33.5 * $k), ($bottom - 64 * $k)))
  $dc.PushTransform($tg)
  foreach ($d in $body) { $dc.DrawGeometry($white, $null, [System.Windows.Media.Geometry]::Parse($d)) }
  $dc.DrawEllipse($eyeB, $null, (New-Object System.Windows.Point 45.5, 27), 2.6, 3.4)
  foreach ($d in $manes) { $dc.DrawGeometry($mane, $pen, [System.Windows.Media.Geometry]::Parse($d)) }
  $dc.Pop()
}
function Save-Png($dv, [int]$w, [int]$h, [string]$path, [bool]$opaque) {
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap $w, $h, 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $src = $rtb
  if ($opaque) { $src = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap $rtb, ([System.Windows.Media.PixelFormats]::Bgr24), $null, 0 }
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
    "foreground" { Draw-Pony $dc $w ($h * 0.93) ($w * 0.74) }                              # adaptive icon: launchers show only the middle 66%
    "round"      { $g = New-Object System.Windows.Media.EllipseGeometry $full; $dc.PushClip($g); $dc.DrawGeometry($bg, $null, $g); Draw-Pony $dc $w $h ($w * 0.80); $dc.Pop() }
    "square"     { $dc.DrawRectangle($bg, $null, $full); Draw-Pony $dc $w $h ($w * 0.82) }
    "maskable"   { $dc.DrawRectangle($bg, $null, $full); Draw-Pony $dc $w $h ($w * 0.74) }
    "legacy"     { $g = New-Object System.Windows.Media.RectangleGeometry $full, ($w * 0.2), ($w * 0.2); $dc.PushClip($g); $dc.DrawGeometry($bg, $null, $g); Draw-Pony $dc $w $h ($w * 0.82); $dc.Pop() }
    "splash"     { $dc.DrawRectangle($bg, $null, $full); $s = [Math]::Min($w, $h) * 0.30; $r = New-Object System.Windows.Rect (($w - $s) / 2), (($h - $s) / 2), $s, $s
                   $g = New-Object System.Windows.Media.RectangleGeometry $r, ($s * 0.2), ($s * 0.2); $dc.PushClip($g)
                   $dc.DrawGeometry((New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(40, 255, 255, 255))), $null, $g)
                   $dc.PushTransform((New-Object System.Windows.Media.TranslateTransform (($w - $s) / 2), 0)); Draw-Pony $dc $s ($r.Bottom) ($s * 0.82); $dc.Pop(); $dc.Pop() }
  }
  $dc.Close(); Save-Png $dv $w $h $path ($path -match "AppIcon|apple-touch")   # App Store and iOS home-screen icons must be opaque
  "{0,-11} {1}x{2} {3}" -f $kind, $w, $h, ($path.Substring($repo.Length + 1))
}
$res = Join-Path $root "android\app\src\main\res"
Get-ChildItem $res -Recurse -Filter "ic_launcher_foreground.png" | ForEach-Object { Make $_.FullName "foreground" }
Get-ChildItem $res -Recurse -Filter "ic_launcher_round.png" | ForEach-Object { Make $_.FullName "round" }
Get-ChildItem $res -Recurse -Filter "ic_launcher.png" | ForEach-Object { Make $_.FullName "legacy" }
Get-ChildItem $res -Recurse -Filter "splash.png" | ForEach-Object { Make $_.FullName "splash" }
$xc = Join-Path $root "ios\App\App\Assets.xcassets"
Get-ChildItem "$xc\AppIcon.appiconset" -Filter "*.png" | ForEach-Object { Make $_.FullName "square" }
Get-ChildItem "$xc\Splash.imageset" -Filter "*.png" | ForEach-Object { Make $_.FullName "splash" }
# Website, home-screen and Windows shortcut icons
$web = Join-Path $repo "web\icons"
foreach ($f in "icon-192.png", "icon-512.png", "app.ico.png") { Make (Join-Path $web $f) "legacy" }
Make (Join-Path $web "icon-maskable-512.png") "maskable"
Make (Join-Path $web "apple-touch-icon.png") "square"
# app.ico: one 256 x 256 PNG image inside an .ico wrapper
$png = [IO.File]::ReadAllBytes((Join-Path $web "app.ico.png"))
$ms = New-Object IO.MemoryStream; $bw = New-Object IO.BinaryWriter $ms
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
$bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([UInt16]1); $bw.Write([UInt16]32); $bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
$bw.Write($png); $bw.Flush(); [IO.File]::WriteAllBytes((Join-Path $web "app.ico"), $ms.ToArray()); "ico         256x256 web\icons\app.ico"
# Adaptive icon background colour
$bgXml = Join-Path $res "values\ic_launcher_background.xml"
if (Test-Path $bgXml) { (Get-Content $bgXml -Raw) -replace '#[0-9A-Fa-f]{6}', '#B8306F' | Set-Content $bgXml -Encoding utf8 -NoNewline }
