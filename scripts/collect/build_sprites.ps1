# Packs card thumbnails into JPEG sprite sheets (10x10 cells of 180x248) and writes an id -> [sheet, cell] map.
param([string]$Out = "$env:TEMP\mlp\out")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
$W = 180; $H = 248; $COLS = 10; $PER = 100
$dir = "$env:TEMP\mlp\thumbs"
New-Item -ItemType Directory -Force "$Out\sprites" | Out-Null
$rows = Get-Content "$env:TEMP\mlp\thumbs.tsv" | ForEach-Object { $p = $_ -split "`t"; [pscustomobject]@{ id = $p[0]; file = Join-Path $dir (($p[0] -replace '[^A-Za-z0-9\-]', '_') + '.webp') } } |
  Where-Object { (Test-Path $_.file) -and (Get-Item $_.file).Length -gt 1000 }
$rows = @($rows)
"usable thumbs: $($rows.Count)"
$map = New-Object System.Text.StringBuilder
[void]$map.Append('{')
$sheet = 0; $first = $true
for ($start = 0; $start -lt $rows.Count; $start += $PER) {
  $chunk = $rows[$start..([Math]::Min($start + $PER, $rows.Count) - 1)]
  $nrows = [Math]::Ceiling($chunk.Count / $COLS)
  $dv = New-Object System.Windows.Media.DrawingVisual
  $dc = $dv.RenderOpen()
  $dc.DrawRectangle([System.Windows.Media.Brushes]::White, $null, (New-Object System.Windows.Rect 0, 0, ($W * $COLS), ($H * $nrows)))
  for ($i = 0; $i -lt $chunk.Count; $i++) {
    $r = $chunk[$i]
    try {
      $bi = New-Object System.Windows.Media.Imaging.BitmapImage
      $bi.BeginInit(); $bi.CacheOption = 'OnLoad'; $bi.DecodePixelWidth = $W; $bi.UriSource = [Uri]$r.file; $bi.EndInit(); $bi.Freeze()
      $x = ($i % $COLS) * $W; $y = [Math]::Floor($i / $COLS) * $H
      $dc.DrawImage($bi, (New-Object System.Windows.Rect $x, $y, $W, $H))
      if (-not $first) { [void]$map.Append(',') }; $first = $false
      [void]$map.Append('"' + $r.id + '":[' + $sheet + ',' + $i + ']')
    } catch { "skip $($r.id): $($_.Exception.Message)" }
  }
  $dc.Close()
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap ($W * $COLS), ($H * $nrows), 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $enc = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
  $enc.QualityLevel = 78
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
  $fs = [IO.File]::Create("$Out\sprites\s$sheet.jpg"); $enc.Save($fs); $fs.Close()
  "sheet $sheet : $($chunk.Count) cards, $([Math]::Round((Get-Item "$Out\sprites\s$sheet.jpg").Length / 1KB)) KB"
  $sheet++
}
[void]$map.Append('}')
[IO.File]::WriteAllText("$Out\sprites.json", $map.ToString(), [Text.UTF8Encoding]::new($false))
"sheets: $sheet"
