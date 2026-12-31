# Export und Migration

## Daten aus der Access-MDB neu importieren

Voraussetzung: `mdbtools` (`brew install mdbtools`).

```bash
cd hosechnopf
npm run export:mdb   # exportiert Kunden/Artikel/Konti/Journal nach export/ und importiert in db/hosechnopf.sqlite
```

Die so erzeugte Datei wird beim Start nicht automatisch geöffnet – in der App über **„Datenbank öffnen…“** auswählen (oder `HOSECHNOPF_DB="$PWD/db/hosechnopf.sqlite" npm start`).

Der anonymisierte Testbestand kann aus den CSV-Exporten neu erzeugt werden:
```bash
npx tsx scripts/anonymize-export.ts export export-anonym db/dev-anonym.sqlite
```

- `Kunden.ID1` bleibt interne `customers.id`, `Kunden.ID` wird `customer_number`.
- `Artikel.KundeID` referenziert `customers.id`.
- Alte `Abgerechnet`-Datumswerte werden in echte `payouts` gruppiert; Sentinel/NULL werden zu `NULL` (kein Datums-Sentinel mehr).
- Provision = exakt pro Artikel gerechnet (auf Rappen gerundet), Auszahlungssumme kaufmännisch auf **CHF 0.05** gerundet.
