# Hosechnopf (Electron + Angular + SQLite)

# Anwender

siehe Hompage auf [https://luechtdiode.github.io/hosechnopf/](https://luechtdiode.github.io/hosechnopf/)

# Entwickler

## Start

```bash
npm install
npm --prefix app install
npm start          # baut Main + Angular und startet Electron
```

Dev-Modus (mit Hot-Reload des Renderers):
```bash
npm run dev
```

## Datenbank-Auswahl: Entwicklung vs. Distributable

- **Entwicklung (`npm start` / `npm run dev`, nicht packaged):** Öffnet standardmäßig den **anonymisierten Testbestand** `db/dev-anonym.sqlite`. In der Kopfzeile der App erscheint dazu der Hinweis **„Testbestand (anonym)“**.
- **Distributable (packaged App):** Enthält **keinen Testbestand und keine reale Datenbank** und öffnet auch keinen automatisch. Beim ersten Start erscheint ein **Dialog zum expliziten Öffnen einer bestimmten `.sqlite`-Datenbank oder zum Anlegen einer neuen leeren Datenbank** („Bestehende öffnen…“ / „Neue anlegen…“ / „Beenden“). Die gewählte Datenbank wird in `userData/settings.json` (`lastDbPath`) gespeichert und beim nächsten Start der packaged App automatisch wieder geöffnet.
- **Wechseln zur Laufzeit:** Jederzeit über die Buttons **„Datenbank öffnen…“ / „Neue Datenbank…“** oben in der App oder über das Menü **Datei → Datenbank öffnen… (`Cmd/Ctrl+O`) / Neue Datenbank anlegen… (`Cmd/Ctrl+Shift+N`)**. Bestehende SQLite-Dateien werden dabei automatisch auf das aktuelle Schema (v3) migriert; reale DB-Dateien werden durch Öffnen migriert – ggf. vorher Sicherungskopie anlegen. Die reale Bestands-DB liegt unter `db/hosechnopf.sqlite` (per „Datenbank öffnen…“ wählbar) bzw. Backups in `db/backups/`.
- **Beenden:** Das Schließen des Hauptfensters (rot bzw. `Cmd+W`) beendet die App auf allen Plattformen inklusive macOS und schließt die Datenbank sauber.
- **`HOSECHNOPF_DB=/pfad/zur.sqlite`:** Überschreibt die Standardwahl in beiden Modi explizit (z. B. für Tests).

### Distributable lokal bauen (macOS)

```bash
npm run dist       # baut dist-package/Hosechnopf-0.1.0-arm64-mac.zip (ohne Test-/Realdaten)
npm run dist:dir   # baut nur die entpackte App dist-package/mac-arm64/Hosechnopf.app zum lokalen Testen
```

Die Konfiguration liegt in `electron-builder.yml` (nur `dist/src`, `app/dist/app/browser` und Laufzeit-Abhängigkeiten; `db/`, `export/`, `export-anonym/` und Backups sind nicht enthalten). Lokale Builds sind unsigniert (`identity: null`); auf einem anderen Mac ggf. per Rechtsklick → „Öffnen“ starten.

### Unsignierte Multi-Plattform-Pipeline (GitHub Actions)

Workflow: `.github/workflows/build-packages.yml` („Unsignierte Installationspakete“).

- **Auslöser:** Push auf `main`/`master`, Pull Requests, manuell (`workflow_dispatch`) sowie Git-Tags `v*`.
- **Läuft in Matrix auf nativen Runnern** (nach Lint, Vitest und Karma-UI-Tests):
  - `macos-15-intel`: **macOS Universal** (`arm64` + `x86_64` in einer Datei) als `.dmg` und `.zip` (`Hosechnopf-<version>-universal.dmg`, `Hosechnopf-<version>-universal-mac.zip`).
  - `windows-latest`: **Windows x64** NSIS-Installer (`Hosechnopf-Setup-<version>-x64.exe`, pro Benutzer ohne Admin-Rechte installierbar).
  - `ubuntu-latest`: **Linux x64** als `.AppImage` und `.deb` (`hosechnopf_<version>_amd64.deb`).
- **Ergebnis:** Pro Plattform ein Download-Artefakt unter *Actions → Run → Artifacts* (`*-unsigned`, 30 Tage Aufbewahrung). Bei einem Push eines Tags `v*` (z. B. `git tag v0.1.0 && git push origin v0.1.0`) werden zusätzlich alle Pakete plus `SHA256SUMS.txt` automatisch an ein **GitHub Release** angehängt.
- **Alle CI-Pakete sind unsigniert** (`CSC_IDENTITY_AUTO_DISCOVERY=false`, macOS `identity=null`, `--publish never`); für signierte Releases siehe [`howto-sign-github-actions.md`](howto-sign-github-actions.md).
- **Hinweise für Endnutzer ohne Signatur:**
  - **macOS:** App aus DMG in den Programme-Ordner ziehen; beim ersten Start per Rechtsklick → „Öffnen“ bestätigen oder Quarantäne-Attribut entfernen: `xattr -dr com.apple.quarantine /Applications/Hosechnopf.app`.
  - **Windows:** Im SmartScreen-Dialog auf „Weitere Informationen“ → „Trotzdem ausführen“ klicken.
  - **Linux:** `.deb` mit `sudo apt install ./hosechnopf_*_amd64.deb` installieren (zieht Abhängigkeiten automatisch nach) oder AppImage ausführbar machen (`chmod +x Hosechnopf-*.AppImage`) und starten (benötigt FUSE, unter Ubuntu `libfuse2t64` bzw. `libfuse2`).

### Prospekt-Webseite (GitHub Pages)

Die statische Produktseite liegt in `docs/` (`index.html`, `.nojekyll` und Retina-Screenshots in `docs/screenshots/` — alle Screenshots zeigen den anonymisierten Testbestand). Sie benötigt keinen Build-Schritt und keine externen Abhängigkeiten.

Zum Veröffentlichen:
1. `docs/` committen und nach `main` pushen.
2. Im GitHub-Repository unter **Settings → Pages** bei *Build and deployment* **Source: „Deploy from a branch“** und **Branch: `main` / Ordner: `/docs`** wählen und speichern.
3. Nach kurzer Zeit ist die Seite unter `https://luechtdiode.github.io/hosechnopf/` erreichbar. Lokal lässt sich `docs/index.html` auch direkt im Browser öffnen.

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
mkdir -p .smoke && cp db/dev-anonym.sqlite .smoke/test.sqlite
HOSECHNOPF_DB="$PWD/.smoke/test.sqlite" npm run smoke  # Electron-Smoke-Test gegen eine Kopie
rm -rf .smoke
```

## Architektur

- `src/domain/`: Geldrundung, Auszahlungslogik, Buchhaltungsregeln/Beleg-Builder (`accounting.ts`), CSV/BKS-Exportformate (reine Funktionen).
- `src/db/`: SQLite (`node:sqlite` aus Node/Electron, ohne native Module), Schema, Migrationen (`migrations.ts`, `user_version`), `Store` (atomare Transaktionen inkl. automatischer Buchungen).
- `src/import/`: MDB-CSV-Importer (Transaktionen, Dry-Run, Reconciliation-Report).
- `src/main/`: Electron-Main, typisierte IPC-Handler mit Zod-Validierung, sicheres Preload (`contextIsolation: true`).
- `app/`: Angular 19 Renderer (kein direkter DB-Zugriff, nur IPC via `window.hosechnopf`).
