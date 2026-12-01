#!/bin/bash
# Polite scrape of public PonyRec pages (cards, deck browse, deck detail)
OUT="$TEMP/mlp/pr"; mkdir -p "$OUT/cards" "$OUT/browse" "$OUT/decks"
UA="Mozilla/5.0 (deck-stats personal project)"
get(){ curl -sL -m 40 -A "$UA" -o "$2" "$1"; sleep 0.4; }
for i in $(seq 1 30); do f="$OUT/cards/p$i.html"; [ -s "$f" ] || get "https://ponyrec.net/cards?include_unreleased=1&page=$i" "$f"; grep -q '"data":\[\]' "$f" 2>/dev/null && break; grep -q '&quot;data&quot;:\[\]' "$f" && break; done
for i in $(seq 1 20); do f="$OUT/browse/p$i.html"; [ -s "$f" ] || get "https://ponyrec.net/decks/browse?page=$i" "$f"; grep -q '&quot;data&quot;:\[\]' "$f" && break; done
grep -ohE '&quot;slug&quot;:&quot;[a-z0-9]+&quot;' "$OUT"/browse/*.html | sed 's/.*&quot;:&quot;//; s/&quot;//' | sort -u > "$OUT/slugs.txt"
echo "slugs: $(wc -l < $OUT/slugs.txt)"
while read s; do f="$OUT/decks/$s.html"; [ -s "$f" ] || get "https://ponyrec.net/decks/$s" "$f"; done < "$OUT/slugs.txt"
echo "done: $(ls $OUT/decks | wc -l) decks, $(ls $OUT/cards | wc -l) card pages"
