# Writes consensus-by-archetype.csv: per archetype (Main Character name), per zone, each card's play rate and average copies.
param([string]$OutCsv)
Add-Type -AssemblyName System.Web.Extensions
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer; $ser.MaxJsonLength = 200MB
$cardList = $ser.DeserializeObject([IO.File]::ReadAllText("$env:TEMP\mlp\out\cards.json"))
$deckList = $ser.DeserializeObject([IO.File]::ReadAllText("$env:TEMP\mlp\out\decks.json"))
$script:CardMap = @{}; foreach ($x in $cardList) { $script:CardMap[$x['id']] = $x }
$script:KeyCache = @{}
function Get-Key([string]$id) {
  if ($script:KeyCache.ContainsKey($id)) { return $script:KeyCache[$id] }
  $card = $script:CardMap[$id]; $k = $id; if ($card -and $card['copy']) { $k = $card['copy'] }
  $r = $(if ($script:CardMap.ContainsKey($k)) { $k } else { $id })
  $s = $k -replace '^※','' -replace '-(S|TO|TOS)$','' -replace '^(.+-ER\d+)[DN]$','$1'
  if ($script:CardMap.ContainsKey($s)) { $r = $s } elseif ($script:CardMap.ContainsKey(($s -replace 'P$',''))) { $r = $s -replace 'P$','' }
  $script:KeyCache[$id] = $r; return $r
}
$prep = foreach ($d in $deckList) {
  $z = @{}; $cnt = @{}
  foreach ($zn in 'main','scene','story') {
    $m = @{}
    foreach ($e in $d[$zn]) { $k = Get-Key $e[0]; $m[$k] = [int]$m[$k] + [int]$e[1] }
    $z[$zn] = $m; $cnt[$zn] = [int](($m.Values | Measure-Object -Sum).Sum)
  }
  $mc = $(if ($d['mc']) { Get-Key $d['mc'] } else { $null })
  $tour = ($d['src'] -eq 'dreamtcg') -or (@($d['tags'] | Where-Object { $_ -match 'tournament' }).Count -gt 0)
  [pscustomobject]@{ arch = $(if ($mc -and $script:CardMap[$mc]) { $script:CardMap[$mc]['name'] } else { 'Unknown' }); z = $z; tour = $tour
    legal = ($cnt['main'] -eq 50 -and $cnt['scene'] -eq 15 -and $cnt['story'] -eq 4 -and [bool]$mc) }
}
$rows = New-Object System.Collections.ArrayList
foreach ($scope in 'All complete decks','Tournament decks') {
  $pool = @($prep | Where-Object { $_.legal -and ($scope -eq 'All complete decks' -or $_.tour) })
  foreach ($g in ($pool | Group-Object arch | Sort-Object Count -Descending)) {
    $n = $g.Count
    foreach ($zn in 'main','scene','story') {
      $agg = @{}
      foreach ($d in $g.Group) { foreach ($k in $d.z[$zn].Keys) { if (-not $agg.ContainsKey($k)) { $agg[$k] = @(0,0) }; $agg[$k][0]++; $agg[$k][1] += $d.z[$zn][$k] } }
      foreach ($k in $agg.Keys) {
        $rate = $agg[$k][0] / $n
        $lvl = $(if ($rate -ge .8) {'Staple'} elseif ($rate -ge .5) {'Core'} elseif ($rate -ge .2) {'Flex'} else {'Tech'})
        $card = $script:CardMap[$k]
        [void]$rows.Add([pscustomobject]@{ Scope=$scope; Archetype=$g.Name; Decks=$n; Zone=$zn; CardNumber=$k; Card=$card['name']; Type=$card['type']; Cost=$card['cost']
          PlayRatePct=[Math]::Round($rate*100,1); DecksPlaying=$agg[$k][0]; AvgCopies=[Math]::Round($agg[$k][1]/$agg[$k][0],2); Consensus=$lvl; Effect=$card['text'] })
      }
    }
  }
}
$zoneOrder = @{main=0;scene=1;story=2}
$rows | Sort-Object Scope, Archetype, @{e={$zoneOrder[$_.Zone]}}, @{e='PlayRatePct';Descending=$true} | Export-Csv $OutCsv -NoTypeInformation -Encoding UTF8
"rows: $($rows.Count)"
$rows | Where-Object { $_.Scope -eq 'Tournament decks' -and $_.Zone -eq 'main' -and $_.PlayRatePct -ge 80 } | Group-Object Archetype | ForEach-Object {
  "{0} ({1} tournament decks): {2}" -f $_.Name, $_.Group[0].Decks, (($_.Group | Sort-Object PlayRatePct -Descending | ForEach-Object { "$($_.Card) $($_.CardNumber) $($_.PlayRatePct)%" }) -join '; ')
}
