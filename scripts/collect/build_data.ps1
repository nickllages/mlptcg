# Builds cards.json and decks.json from the collected PonyRec pages, DreamTCG card DB and DreamTCG top decks.
param([string]$Out = "$env:TEMP\mlp\out")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web
Add-Type -AssemblyName System.Web.Extensions
$ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$ser.MaxJsonLength = 200MB
$base = "$env:TEMP\mlp"
New-Item -ItemType Directory -Force $Out | Out-Null

function Read-Page($path) {
  $s = [IO.File]::ReadAllText($path)
  $m = [regex]::Match($s, 'data-page="([^"]*)"')
  if (-not $m.Success) { return $null }
  return $ser.DeserializeObject([System.Web.HttpUtility]::HtmlDecode($m.Groups[1].Value))
}
function Norm-Id([string]$id) {
  if (-not $id) { return $id }
  if ($id -match '^※?TK-') { return $id }
  $id = $id -replace '^※', ''
  $id = $id -replace '-(S|TO|TOS)$', ''
  $id = $id -replace '^(.+-ER\d+)[DN]$', '$1'
  return $id
}

# ---------- Cards: PonyRec ----------
$cards = [ordered]@{}
Get-ChildItem "$base\pr\cards\*.html" | ForEach-Object {
  $p = Read-Page $_.FullName
  if (-not $p) { return }
  foreach ($c in $p['props']['cards']['data']) {
    $id = $c['card_number']
    if ($cards.Contains($id)) { continue }
    $kw = @(); foreach ($k in $c['keywords']) { $kw += $k['name'] }
    $fam = @(); if ($c['axes'] -and $c['axes']['functionFamilies']) { $fam = @($c['axes']['functionFamilies']) }
    $cards[$id] = [ordered]@{
      id = $id; name = $c['name']; type = $c['subtype']; set = $c['set']['set_code']; series = $c['set']['series_name']
      rarity = $c['rarity']; cost = $c['harmony_cost']; insp = $c['inspiration']; everyday = [bool]$c['is_everyday']
      stage = $c['story_stage']; title = $c['main_title']; sub = $c['subtitle']; kw = $kw; fam = $fam
      copy = $c['copy_key']; variant = $c['variant_label']; status = $c['release_status']
      thumb = $c['thumb_url']; img = $c['image_url']; wiki = $c['wiki_url']; text = $null; src = 'pr'
    }
  }
}
"PonyRec cards: $($cards.Count)"

# ---------- Cards: DreamTCG (adds English effect text, fills gaps) ----------
$dream = $ser.DeserializeObject([IO.File]::ReadAllText("$base\raw\dream_db.json"))
$typeMap = @{ 'Character'='character'; 'Event'='event'; 'Item'='item'; 'Scene'='scene'; 'Story'='story'; 'Main Character'='main-character' }
$added = 0; $texted = 0
foreach ($d in $dream) {
  $id = Norm-Id $d['id']
  if ($cards.Contains($id)) {
    $c = $cards[$id]
    if (-not $c.text -and $d['ability']) { $c.text = $d['ability']; $texted++ }
    if (-not $c.title -and $d['story_title']) { $c.title = $d['story_title'] }
  } else {
    $t = $d['type']; if ($typeMap.ContainsKey($t)) { $t = $typeMap[$t] } elseif ($t) { $t = $t.ToLower() }
    $kw = @(); if ($d['subtype']) { $kw = @($d['subtype']) }
    $cards[$id] = [ordered]@{
      id = $id; name = $d['name']; type = $t; set = $d['deck']; series = $null; rarity = $d['rarity']
      cost = $d['cost']; insp = $d['power']; everyday = $false; stage = $d['story_stage']; title = $d['story_title']; sub = $null
      kw = $kw; fam = @(); copy = $id; variant = $null; status = 'dream-only'; thumb = $null; img = $null; wiki = $null
      text = $d['ability']; src = 'dream'
    }
    $added++
  }
}
"Dream text merged: $texted, dream-only cards added: $added, total: $($cards.Count)"

# ---------- Decks: PonyRec ----------
$owners = @{}; $legal = @{}; $kwTop = @{}
Get-ChildItem "$base\pr\browse\*.html" | ForEach-Object {
  $p = Read-Page $_.FullName
  foreach ($d in $p['props']['decks']['data']) {
    $owners[$d['slug']] = $d['owner']; $legal[$d['slug']] = [bool]$d['legal']
  }
}
$decks = New-Object System.Collections.ArrayList
$order = 0
foreach ($slug in (Get-Content "$base\pr\slugs.txt")) {
  $f = "$base\pr\decks\$slug.html"
  if (-not (Test-Path $f)) { continue }
  $p = Read-Page $f
  if (-not $p -or -not $p['props']['deck']) { continue }
  $d = $p['props']['deck']
  $main = @(); $scene = @(); $story = @()
  foreach ($e in $d['cards']) {
    $cid = $e['card']['card_number']
    if (-not $cards.Contains($cid)) {
      $c = $e['card']
      $cards[$cid] = [ordered]@{ id=$cid; name=$c['name']; type=$c['subtype']; set=$cid.Split('-')[0]; series=$null; rarity=$c['rarity']; cost=$c['harmony_cost']; insp=$c['inspiration']; everyday=[bool]$c['is_everyday']; stage=$c['story_stage']; title=$c['main_title']; sub=$c['subtitle']; kw=@(); fam=@(); copy=$c['copy_key']; variant=$c['variant_label']; status=$c['release_status']; thumb=$c['thumb_url']; img=$c['image_url']; wiki=$c['wiki_url']; text=$null; src='pr-deck' }
    }
    $pair = @($cid, [int]$e['quantity'])
    switch ($e['zone']) { 'main' { $main += ,$pair } 'scene' { $scene += ,$pair } 'story' { $story += ,$pair } }
  }
  $tags = @(); foreach ($t in $d['tags']) { $tags += $t['name'] }
  $prof = $p['props']['archetypeProfile']
  $mcId = $null; if ($d['main_character']) { $mcId = $d['main_character']['card_number'] }
  [void]$decks.Add([ordered]@{
    src = 'ponyrec'; id = $slug; name = $d['name']; player = $owners[$slug]; event = $null; date = $null; rank = $null; place = $null
    tags = $tags; mc = $mcId; main = $main; scene = $scene; story = $story; legal = $legal[$slug]
    style = $(if ($prof) { $prof['label'] } else { $null }); spokes = $(if ($prof) { $prof['spokes'] } else { $null }); desc = $d['description']; order = $order
    url = "https://ponyrec.net/decks/$slug"
  })
  $order++
}
"PonyRec decks: $($decks.Count)"

# ---------- Decks: DreamTCG top decks ----------
$months = @{January=1;February=2;March=3;April=4;May=5;June=6;July=7;August=8;September=9;October=10;November=11;December=12}
$rankMap = @{ 'First'=1; 'First Runner-up'=2; 'Second Runner-up'=3 }
$i = 0
foreach ($line in [IO.File]::ReadAllLines("$base\dream_topdecks.txt", [Text.Encoding]::UTF8)) {
  if (-not $line.Trim()) { continue }
  $parts = $line -split ' \| '
  $event = $parts[0].Trim(); $meta = $parts[1].Trim(); $rankTxt = $parts[2].Trim(); $name = $parts[3].Trim(); $player = $parts[4].Trim(); $body = $parts[5]
  $dateTxt = ($meta -split ' · ')[0]; $place = $null; if ($meta -match ' · (.+)$') { $place = $Matches[1] }
  $date = $null
  if ($dateTxt -match '^(\d+) (\w+) (\d{4})$') { $date = '{0}-{1:D2}-{2:D2}' -f [int]$Matches[3], $months[$Matches[2]], [int]$Matches[1] }
  $rank = $null; if ($rankMap.ContainsKey($rankTxt)) { $rank = $rankMap[$rankTxt] } elseif ($rankTxt -match '#(\d+)') { $rank = [int]$Matches[1] }
  $mc = $null; $main = @(); $scene = @(); $story = @()
  foreach ($sec in ($body.Trim() -split ' ')) {
    $kv = $sec -split '=', 2
    $list = @()
    foreach ($tok in ($kv[1] -split ',')) {
      if (-not $tok) { continue }
      $q = 1; $cid = $tok
      if ($tok -match '^(.+)\*(\d+)$') { $cid = $Matches[1]; $q = [int]$Matches[2] }
      $list += ,@((Norm-Id $cid), $q)
    }
    switch ($kv[0]) { 'mc' { $mc = $list[0][0] } 'main' { $main = $list } 'scene' { $scene = $list } 'story' { $story = $list } }
  }
  if ($place -and $place -like 'https://*') { $place = 'Online (Discord)' }
  [void]$decks.Add([ordered]@{
    src = 'dreamtcg'; id = "dream-$i"; name = $name; player = $player; event = $event; date = $date; rank = $rank; place = $place
    tags = @('Tournament'); mc = $mc; main = $main; scene = $scene; story = $story; legal = $true; style = $null; spokes = $null; desc = $null; order = $i
    url = 'https://dreamtcg.vercel.app/topdecks/'
  })
  $i++
}
"Dream decks: $i"

function To-Json($v) {
  $sb = New-Object System.Text.StringBuilder
  function W($x) {
    if ($null -eq $x) { [void]$sb.Append('null'); return }
    if ($x -is [psobject] -and $x.PSObject.BaseObject -ne $null -and -not ($x -is [string])) { $x = $x.PSObject.BaseObject }
    if ($x -is [string]) { [void]$sb.Append('"'); [void]$sb.Append([System.Web.HttpUtility]::JavaScriptStringEncode($x)); [void]$sb.Append('"'); return }
    if ($x -is [bool]) { [void]$sb.Append($(if ($x) {'true'} else {'false'})); return }
    if ($x -is [int] -or $x -is [long] -or $x -is [double] -or $x -is [decimal]) { [void]$sb.Append([string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0}', $x)); return }
    if ($x -is [System.Collections.IDictionary]) {
      [void]$sb.Append('{'); $first = $true
      foreach ($k in $x.Keys) { if (-not $first) { [void]$sb.Append(',') }; $first = $false; [void]$sb.Append('"' + $k + '":'); W $x[$k] }
      [void]$sb.Append('}'); return
    }
    if ($x -is [System.Collections.IEnumerable]) {
      [void]$sb.Append('['); $first = $true
      foreach ($e in $x) { if (-not $first) { [void]$sb.Append(',') }; $first = $false; W $e }
      [void]$sb.Append(']'); return
    }
    [void]$sb.Append('"' + [System.Web.HttpUtility]::JavaScriptStringEncode([string]$x) + '"')
  }
  W $v
  return $sb.ToString()
}
# ---------- Write ----------
$cardList = @($cards.Values | Sort-Object { $_.id })
[IO.File]::WriteAllText("$Out\cards.json", (To-Json $cardList), [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText("$Out\decks.json", (To-Json @($decks)), [Text.UTF8Encoding]::new($false))
"wrote cards: $($cardList.Count)  decks: $($decks.Count)"
