#!/usr/bin/env bash
set -euo pipefail
MDB="${1:-Hosechnopf_Hauptbuch.mdb}"
OUT="${2:-export}"
mkdir -p "$OUT"
for t in Kunden Artikel Konti Journal; do
  mdb-export "$MDB" "$t" > "$OUT/$t.csv"
done
echo "exported to $OUT"
wc -l "$OUT"/*.csv
