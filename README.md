# Hosechnopf Modern (Electron + Angular + SQLite)

## Start

```bash
cd modern
npm install
npm --prefix app install
npm start          # baut Main + Angular und startet Electron
```

Dev-Modus (mit Hot-Reload des Renderers):
```bash
npm run dev
```

Die SQLite-Datei liegt standardmäßig in Electron `userData`:
`~/Library/Application Support/hosechnopf-modern/hosechnopf.sqlite`
(Beim ersten Start wird die vorbereitete `modern/hosechnopf.sqlite` dorthin kopiert.)
Für Tests/Experimente kann `HOSECHNOPF_DB=/pfad/zur.sqlite` gesetzt werden.

## Daten aus der Access-MDB neu importieren

Voraussetzung: `mdbtools` (`brew install mdbtools`).

```bash
cd modern
npm run export:mdb   # exportiert Kunden/Artikel/Konti/Journal nach modern/export und importiert in modern/hosechnopf.sqlite
```

- `Kunden.ID1` bleibt interne `customers.id`, `Kunden.ID` wird `customer_number`.
- `Artikel.KundeID` referenziert `customers.id`.
- Alte `Abgerechnet`-Datumswerte werden in echte `payouts` gruppiert; Sentinel/NULL werden zu `NULL` (kein Datums-Sentinel mehr).
- Provision = exakt pro Artikel gerechnet (auf Rappen gerundet), Auszahlungssumme kaufmännisch auf **CHF 0.05** gerundet.

## Funktionen

- **Kunden & Artikel**: Kundensuche/CRUD, drei Artikelansichten (Verfügbar / Verkauft offen / Abgerechnet), Batch-Erfassung, Bearbeiten/Löschen/Verkaufen mit wählbarem Verkaufsdatum und Zahlungskonto, Verkauf rückgängig (per Stornobuchung).
- **Auszahlung**: Alle oder selektierte Artikel auszahlen (mit CHF-0.05-Vorschau, wählbarem Datum und Zahlungskonto), Abrechnung rückgängig (per Stornobuchung), CSV-Export und Legacy-BKS-Export (`.bks` + `.tmp`).
- **Kennzahlen**: Verkäufe am Stichtag (brutto), Auszahlungen am Stichtag, offene Kundenguthaben (exakt), Kassenbestand und Kassenbewegung aus dem Journal, Verkaufssumme Total.
- **Buchhaltung (doppelte Buchhaltung)**:
  - Journalbelege mit beliebigen Soll-/Haben-Zeilen (`journal_entries` + `journal_lines`), streng ausgeglichen (Summe Soll = Summe Haben > 0), Pflichtdatum (`YYYY-MM-DD`, lokal) und Buchungstext. Journalbelege werden nie gelöscht, sondern per Storno-Gegenbeleg (`source_type = 'storno'`) korrigiert.
  - **Automatische Buchungen** (in derselben Transaktion wie der Vorgang):
    - Verkauf: Soll Zahlungskonto (Brutto) / Haben Kundenkreditoren (Kundenanteil) + Kommission (Differenz).
    - Auszahlung: Soll Kundenkreditoren (exakter Betrag) / Haben Zahlungskonto (gerundet) + Ausgleich der CHF-0.05-Rundungsdifferenz direkt über Konto **Kommission**.
  - **Eröffnungsbeleg** (Tab *Einstellungen* im Buchhaltungs-Tab): bucht die offenen Kundenguthaben des Altbestands einmalig (idempotent) von `Eröffnungsbilanz` an `Kundenkreditoren` — Altverkäufe werden nicht rückwirkend gebucht. Bei „Verkauf/Abrechnung rückgängig“ auf Altbestand ohne eigenen Journalbeleg erfolgt ein Ausgleich über `Eröffnungsbilanz`, damit das Konto `Kundenkreditoren` stets exakt den offenen Kundenguthaben entspricht.
  - **Offene Guthaben abschreiben** (Untertab *Offene Guthaben* im Buchhaltungs-Tab): zeigt alle offenen Kundenguthaben (exakt) gruppiert nach Kunde inkl. Artikel-Details und Summenabgleich mit dem Dashboard. Selektiv pro Artikel, pro Kunde oder gesamthaft abschreibbar ohne Geldzahlung (Soll `Kundenkreditoren` / Haben Gegenkonto, Standard `Abschreibungen` — im Panel oder unter *Einstellungen* änderbar). Die Artikel werden mit `written_off_at` markiert, sind nicht mehr auszahlbar und fallen nicht mehr unter die offenen Guthaben; Storno des Abschreibungsbelegs im Journal macht Buchung und Artikelstatus gemeinsam rückgängig. Re-Import aus der MDB überschreibt abgeschriebene Artikel nicht.
  - **Kontenplan & Salden**: Kontenbaum mit Klassen (`aktiv`, `passiv`, `aufwand`, `ertrag`) und Gruppenkonten (`Bilanz`, `Erfolgsrechnung` sind nicht buchbar), Konto-CRUD mit Zyklus- und Familienprüfung, Löschschutz für benutzte Konti, Salden, Kontoauszug mit laufendem Saldo, Erfolgsrechnung und Saldenbilanz nach Stichtag sowie änderbare Standardkonten.
  - **Bilanzabschluss auf Stichtag** (Untertab *Erfolgsrechnung & Bilanz*): bucht einen Abschlussbeleg (`source_type = 'closing'`) per gewähltem Stichtag, der alle nicht abgeschlossenen Erfolgskonten (`aufwand`/`ertrag`, Saldo ≠ 0) auf das buchbare Bilanz-/Passivkonto **Gewinnvortrag** (im Panel oder unter *Einstellungen* wählbar) saldiert. Danach sind Aktiven und Passiven ausgeglichen; der Abschluss ist idempotent pro Datum, verhindert Buchungen nach dem Stichtag und lässt sich im Journal per Storno rückgängig machen (inkl. erneutem Abschluss).
  - **Migration & Re-Import**: Bestehende SQLite-Datenbanken werden beim Start automatisch von Schema v0 nach v1/v2/v3 migriert (altes Journal überführt, `written_off_at`, `writeoff`- und `closing`-Quelltypen, fehlende Standardkonti inkl. `Abschreibungen` und `Gewinnvortrag` ergänzt). MDB-Re-Import dedupliziert Journal über `legacy_id` und Alt-Abrechnungen über `import_key` und überschreibt keine manuellen Buchungen.

## Tests & Qualität

```bash
npm test           # Vitest: Domäne, Rundung, DB/Repos, Buchhaltung, Migration, Import, Export
npm run test:ui    # Angular-Komponententests (Karma / ChromeHeadless)
npm run lint       # TypeScript-Typecheck Main + Angular
npm run build      # Main + Angular Build (Voraussetzung für smoke)
mkdir -p .smoke && cp hosechnopf.sqlite .smoke/test.sqlite
HOSECHNOPF_DB="$PWD/.smoke/test.sqlite" npm run smoke  # Electron-Smoke-Test gegen eine Kopie
rm -rf .smoke
```

## Architektur

- `src/domain/`: Geldrundung, Auszahlungslogik, Buchhaltungsregeln/Beleg-Builder (`accounting.ts`), CSV/BKS-Exportformate (reine Funktionen).
- `src/db/`: SQLite (`node:sqlite` aus Node/Electron, ohne native Module), Schema, Migrationen (`migrations.ts`, `user_version`), `Store` (atomare Transaktionen inkl. automatischer Buchungen).
- `src/import/`: MDB-CSV-Importer (Transaktionen, Dry-Run, Reconciliation-Report).
- `src/main/`: Electron-Main, typisierte IPC-Handler mit Zod-Validierung, sicheres Preload (`contextIsolation: true`).
- `app/`: Angular 19 Renderer (kein direkter DB-Zugriff, nur IPC via `window.hosechnopf`).
