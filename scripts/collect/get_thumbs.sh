#!/bin/bash
OUT="$TEMP/mlp/thumbs"; mkdir -p "$OUT"
n=0
while IFS=$'\t' read -r id url; do
  safe=$(echo "$id" | tr -c 'A-Za-z0-9-\n' '_'); f="$OUT/$safe.webp"
  [ -s "$f" ] || { curl -s -m 40 -A "Mozilla/5.0 (deck-stats personal project)" -o "$f" "$url"; sleep 0.15; }
  n=$((n+1))
done < "$TEMP/mlp/thumbs.tsv"
echo "done $n, files: $(ls $OUT | wc -l), size: $(du -sh $OUT | cut -f1)"
