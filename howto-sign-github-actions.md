# Anleitung: App auf GitHub Actions signieren und notarisieren (macOS)

Mit dieser Anleitung wird das Distributable von **Hosechnopf** (`hosechnopf/`) automatisch per GitHub Actions
mit einem **Developer ID Application**-Zertifikat signiert und bei Apple **notarisiert**.
Das Ergebnis lässt sich auf beliebigen Macs per Doppelklick ohne Gatekeeper-Warnung starten.

Voraussetzungen:
- Aktives **Apple Developer Program** (99 USD/Jahr) mit Rolle **Account Holder** (nur der Account Holder darf „Developer ID“-Zertifikate erstellen).
- Zugriff auf **App Store Connect** (Benutzer und Zugriff / Integrationen).
- Ein macOS-GitHub-Repository mit dem Inhalt von `hosechnopf/` im **Repository-Root**
  (die Datei `.git` liegt direkt in `hosechnopf/`). Falls stattdessen das übergeordnete Verzeichnis das Repo ist, siehe Abschnitt 8.

---

## 1. „Developer ID Application“-Zertifikat erstellen (lokal am Mac)

1. **Schlüsselbundverwaltung** öffnen (`/Applications/Utilities/Keychain Access.app`).
2. Menü **Schlüsselbundverwaltung → Zertifikatsassistent → Zertifikat einer Zertifizierungsinstanz anfordern…**
3. E-Mail-Adresse und Namen eintragen (die im Apple-Entwicklerkonto hinterlegt sind), **„CA-E-Mail-Adresse“ leer lassen**.
4. Option **„Auf Datenträger gesichert“** wählen → *Fortfahren* → Datei `Hosechnopf.certSigningRequest` an einem bekannten Ort speichern (im selben Schritt merkt sich der Mac den privaten Schlüssel im Anmelde-Schlüsselbund).
5. Im Browser auf [developer.apple.com/account/resources/certificates](https://developer.apple.com/account/resources/certificates) gehen → **+** (neues Zertifikat).
6. In der Liste unter *Production* (bzw. *Software*) **„Developer ID Application“** auswählen → *Continue*.
7. Die gespeicherte `.certSigningRequest`-Datei hochladen → *Continue*.
8. Das Zertifikat herunterladen (Datei `developerID_application.cer`).
9. Per **Doppelklick** auf `developerID_application.cer` in die Schlüsselbundverwaltung importieren (in den Schlüsselbund **Anmeldung**).
10. Im Terminal prüfen:
    ```bash
    security find-identity -v -p codesigning
    ```
    Erwartete Ausgabe enthält eine Zeile wie:
    ```
    1) 12AB34CD56... "Developer ID Application: Dein Name (ABCDE12345)"
    ```
    Ohne diese Zeile nicht weitermachen — sonst schlägt das Exportieren des privaten Schlüssels fehl.

---

## 2. Zertifikat mit privatem Schlüssel als `.p12` exportieren

1. In der **Schlüsselbundverwaltung** oben links **„Anmeldung“** (Login) und darunter **„Meine Zertifikate“** wählen.
2. Neben **„Developer ID Application: …“** muss ein kleines Pfeil-Dreieck einen Eintrag **privater Schlüssel** zeigen. Fehlt dieser, liegt das Zertifikat im falschen Schlüsselbund oder auf einem anderen Mac → dort wiederholen.
3. **Rechtsklick** auf das Zertifikat → **„Exportieren“** (nicht einfach per Drag & Drop).
4. Dateiformat: **„Persönlicher Informationsaustausch (.p12)“**.
5. Als Speicherort z. B. `~/Desktop/hosechnopf-cert.p12` wählen (danach in einen sicheren Ordner außerhalb des Git-Repos verschieben, **niemals ins Repo committen**).
6. Ein **starkes Passwort** vergeben und notieren — das wird später das Secret `CSC_KEY_PASSWORD`.
7. Im Terminal Base64-String in die Zwischenablage kopieren:
   ```bash
   base64 -i ~/Desktop/hosechnopf-cert.p12 | pbcopy
   ```
   *(macOS-`base64` erzeugt automatisch eine einzige Zeile. Auf Linux wäre `base64 -w 0 <datei>` nötig.)*

---

## 3. App-Store-Connect API-Schlüssel für die Notarisierung erstellen

1. Auf [appstoreconnect.apple.com](https://appstoreconnect.apple.com) anmelden → **Benutzer und Zugriff** → Reiter **Integrationen** (bei älteren Konten direkt unter Benutzer und Zugriff sichtbar; ggf. links *Team-Schlüssel* wählen).
2. Bei **Team-Schlüssel** auf **+** klicken (Rolle **Account Holder** oder **Admin** nötig):
   - Name: z. B. `github-actions-notarize`
   - Zugriff: **Entwickler** (reicht für Notarisierung aus) oder **App-Manager**
   - *Generieren* klicken.
3. In der Tabelle den neuen Schlüssel öffnen bzw. die Werte notieren:
   - **Schlüssel-ID (Key ID)**: z. B. `A1B2C3D4E5`
   - **Issuer-ID**: UUID oben über der Schlüsselliste (Format `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`)
   - **API-Schlüssel laden (`AuthKey_A1B2C3D4E5.p8`)** herunterladen.
     **Wichtig:** Diese `.p8`-Datei kann von Apple **nur ein einziges Mal** heruntergeladen werden. Sicher an einem Ort außerhalb des Repos aufbewahren.
4. Den `.p8`-Inhalt als Base64 in die Zwischenablage kopieren:
   ```bash
   base64 -i ~/Pfad/zu/AuthKey_A1B2C3D4E5.p8 | pbcopy
   ```

---

## 4. Secrets in GitHub hinterlegen

Wir legen die Secrets in einer abgeschotteten **Environment „release“** ab, damit nur explizit freigegebene Release-Workflows darauf zugreifen können (kein Zugriff aus normalen PRs).

1. Auf GitHub im Repository (`hosechnopf` als Repo-Root) öffnen:
   **Settings → Environments → New environment**
2. Name exakt: `release` → **Configure environment** klicken.
3. Optional unter *Deployment protection rules* **„Required reviewers“** aktivieren, damit Releases vor dem Signieren manuell bestätigt werden müssen.
4. Im Abschnitt **Environment secrets** diese 5 Secrets mit **Add secret** anlegen:

| Secret-Name | Exakter Inhalt | Wie erzeugen |
|---|---|---|
| `CSC_LINK` | Base64-String des `.p12` | `base64 -i hosechnopf-cert.p12 \| pbcopy` (Schritt 2) |
| `CSC_KEY_PASSWORD` | Passwort der `.p12`-Datei | Beim `.p12`-Export vergeben |
| `APPLE_API_KEY_BASE64` | Base64-String der `.p8` | `base64 -i AuthKey_....p8 \| pbcopy` (Schritt 3) |
| `APPLE_API_KEY_ID` | Key ID als Klartext, z. B. `A1B2C3D4E5` | App Store Connect (Schritt 3) |
| `APPLE_API_ISSUER` | Issuer UUID als Klartext | App Store Connect (Schritt 3) |

**Alternative ohne Environment:** Diese 5 Secrets auch unter **Settings → Secrets and variables → Actions → New repository secret** anlegen kann. Dann im Workflow aus Schritt 5 die Zeile `environment: release` entfernen.

Die ursprünglichen Dateien (`hosechnopf-cert.p12`, `AuthKey_*.p8`, `developerID_application.cer`) danach auf deiner Festplatte in einem sicheren Passwort-Manager/Archiv ablegen und Kopien auf dem Desktop löschen. Im `.gitignore` sind `*.p12`, `*.p8` und `*.cer` bereits ausgeschlossen.

---

## 5. Workflow-Datei anlegen

Datei **`.github/workflows/release.yml`** im Root des Repos erstellen (`mkdir -p .github/workflows`) und exakt diesen Inhalt einfügen:

```yaml
name: Release macOS (signiert & notarisiert)

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build-sign-notarize:
    runs-on: macos-15-intel
    environment: release
    steps:
      - name: Repository auschecken
        uses: actions/checkout@v4

      - name: Node.js einrichten
        uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: npm

      - name: Abhängigkeiten installieren
        run: |
          npm ci
          npm --prefix app ci

      - name: Lint, Tests und Build ausführen
        run: |
          npm run lint
          npm test
          npm run test:ui
          npm run build

      - name: Apple API-Key als temporäre Datei schreiben
        env:
          APPLE_API_KEY_BASE64: ${{ secrets.APPLE_API_KEY_BASE64 }}
        run: echo "$APPLE_API_KEY_BASE64" | base64 --decode > "$RUNNER_TEMP/AuthKey.p8"

      - name: App signieren und bei Apple notarisieren
        env:
          CSC_LINK: ${{ secrets.CSC_LINK }}
          CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
          APPLE_API_KEY: ${{ runner.temp }}/AuthKey.p8
          APPLE_API_KEY_ID: ${{ secrets.APPLE_API_KEY_ID }}
          APPLE_API_ISSUER: ${{ secrets.APPLE_API_ISSUER }}
          CSC_IDENTITY_AUTO_DISCOVERY: 'true'
        run: |
          npx electron-builder --mac zip --arm64 --publish never \
            -c.mac.identity="Developer ID Application" \
            -c.notarize=true

      - name: Signatur und Notarisierung verifizieren
        run: |
          APP="dist-package/mac-arm64/Hosechnopf.app"
          codesign --verify --deep --strict --verbose=2 "$APP"
          codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "Authority=Developer ID Application|Runtime Version"
          spctl -a -t exec -vv "$APP"

      - name: Temporären API-Key löschen
        if: always()
        run: rm -f "$RUNNER_TEMP/AuthKey.p8"

      - name: ZIP an GitHub Release anhängen (bei Tag-Push)
        if: startsWith(github.ref, 'refs/tags/')
        uses: softprops/action-gh-release@v2
        with:
          files: dist-package/*.zip

      - name: ZIP als Workflow-Artefakt speichern (auch bei manuellem Lauf)
        uses: actions/upload-artifact@v4
        with:
          name: Hosechnopf-macOS-signed
          path: dist-package/*.zip
          retention-days: 14
```

### Warum diese Befehle funktionieren
- `identity: null` und `notarize` aus der lokalen `electron-builder.yml` werden auf der Kommandozeile über `-c.mac.identity="Developer ID Application" -c.notarize=true` gezielt nur für den CI-Build überschrieben. Lokales `npm run dist` bleibt weiterhin unsigniert und berührt niemals deinen Schlüsselbund.
- electron-builder erkennt `CSC_LINK` und `CSC_KEY_PASSWORD` automatisch, legt auf dem macOS-Runner einen temporären Schlüsselbund an, importiert das Zertifikat und löscht den Schlüsselbund nach dem Job wieder.
- Mit `APPLE_API_KEY` (Pfad zur `.p8`-Datei), `APPLE_API_KEY_ID` und `APPLE_API_ISSUER` nutzt electron-builder intern `notarytool`, lädt die App zu Apple hoch, wartet auf das Ergebnis und stapelt den Notarisierungsnachweis direkt an die `.app`, **bevor** das ZIP gepackt wird.
- `npm run build` läuft vor `npx electron-builder`, weil direkter Aufruf von `electron-builder` nicht automatisch unsere TypeScript-/Angular-Builds auslöst.

---

## 6. Testen ohne Git-Tag (manueller Lauf)

1. Die neue Datei `.github/workflows/release.yml` committen und pushen:
   ```bash
   git add .github/workflows/release.yml
   git commit -m "CI: signierter und notarisierter macOS-Release-Workflow"
   git push
   ```
2. Auf GitHub im Repo zum Reiter **Actions** → links **„Release macOS (signiert & notarisiert)“** wählen.
3. Rechts auf **Run workflow** klicken → Branch `main` (bzw. aktueller Branch) wählen → **Run workflow**.
4. Den Lauf öffnen und die Schritte verfolgen. Der Schritt **App signieren und bei Apple notarisieren** dauert typischerweise 2–5 Minuten.
5. Nach erfolgreichem Ende liegt das fertige Paket unter **Summary → Artifacts → Hosechnopf-macOS-signed** zum Herunterladen bereit. Das ZIP entpacken und per `spctl -a -t exec -vv Hosechnopf.app` auf einem Mac prüfen (Erwartung: `accepted`, `source=Notarized Developer ID`).

---

## 7. Offizielles Release erzeugen

Version in `package.json` hochzählen (optional, erscheint im Dateinamen), committen und einen passenden Tag pushen:

```bash
git tag v0.2.0
git push origin v0.2.0
```

Der Workflow läuft automatisch an und hängt die fertige Datei
`Hosechnopf-<version>-arm64-mac.zip` an ein neues **GitHub Release** mit Tag `v0.2.0`.

---

## 8. Sonderfälle

### Repo-Root ist NICHT `hosechnopf/` (sondern der übergeordnete Ordner)
Dann im Job `build-sign-notarize` direkt unter `environment: release` einfügen:
```yaml
    defaults:
      run:
        working-directory: hosechnopf
```
Damit laufen `npm ci`, `npm run lint/test/build` und `npx electron-builder` automatisch in `hosechnopf/`.
Anschließend in **drei** Schritten die Pfade anpassen, da `defaults.run.working-directory` nur `run`-Befehle betrifft:
1. Schritt **Signatur und Notarisierung verifizieren**:
   ```yaml
          run: |
            APP="hosechnopf/dist-package/mac-arm64/Hosechnopf.app"
            codesign --verify --deep --strict --verbose=2 "$APP"
            codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "Authority=Developer ID Application|Runtime Version"
            spctl -a -t exec -vv "$APP"
   ```
2. Schritt **ZIP an GitHub Release anhängen (bei Tag-Push)** unter `with:`:
   `files: hosechnopf/dist-package/*.zip`
3. Schritt **ZIP als Workflow-Artefakt speichern** unter `with:`:
   `path: hosechnopf/dist-package/*.zip`

Die Schritte `npm ci`, `npm run lint` usw. laufen über `defaults.run.working-directory` weiterhin direkt in `hosechnopf/` (für `npm ci` und `npm --prefix app ci` ist also keine Pfadänderung nötig). Der Schritt `npx electron-builder` läuft ebenfalls in `hosechnopf/`. Die Schritte `Apple API-Key als temporäre Datei schreiben` und `Temporären API-Key löschen` nutzen nur `$RUNNER_TEMP` und funktionieren ohne Änderung.

### Intel-Macs oder Universal-App statt nur Apple Silicon
Im YAML in den Schritten „Signieren & Notarisieren“ und „Verifizieren“:
- Statt `--arm64` → `--universal` (für Intel + Apple Silicon in einer Datei; ZIP wird ca. 220 MB groß statt 112 MB), oder
- Zusätzlich einen zweiten Build-Lauf mit `--x64` auf Runner `macos-15-intel` (Intel) einrichten (ARM64-only Builds laufen auf `macos-15`).

---

## 9. Fehlerbehebung (häufige Fehlermeldungen)

| Fehlermeldung im Action-Log | Ursache und Lösung |
|---|---|
| `unable to find a valid code signing identity` / `no identity found` | `CSC_LINK` enthält kein `.p12` mit privatem Schlüssel (oft nur `.cer` exportiert) oder `CSC_KEY_PASSWORD` ist falsch. Schritt 2 exakt unter **„Meine Zertifikate“** wiederholen. |
| `password incorrect` / `error:09FFF00D` / `MAC verification failed` | `CSC_KEY_PASSWORD` stimmt nicht mit dem Passwort der `.p12` überein. Secret im GitHub-UI neu setzen. |
| HTTP 401 / `Invalid credentials` beim Notarisieren | Falsche `APPLE_API_KEY_ID` oder `APPLE_API_ISSUER`, oder `.p8`-Datei beschädigt. Base64 neu aus der Original-`.p8` erzeugen (`base64 -i Datei | pbcopy`, keine Zeilenumbrüche einfügen). |
| HTTP 403 / `does not have permission` beim Notarisieren | API-Key hat keine ausreichende Rolle (mind. **Entwickler** im Team-Schlüssel) oder gehört zu einem anderen Apple-Developer-Team als das `Developer ID`-Zertifikat. |
| `Developer ID` Zertifikat kann nicht angelegt werden (Option fehlt) | Du bist im Apple-Developer-Konto nicht **Account Holder** oder die Mitgliedschaft ist abgelaufen. |
| `spctl` meldet `rejected` nach erfolgreichem Build | Prüfen, ob `-c.mac.identity="Developer ID Application"` im Log tatsächlich signiert hat (`signed app` statt `skipped macOS code signing`). Falls `identity: null` greift, wurde die CLI-Option falsch übernommen. |

---

## 10. Lokal nach Signatur prüfen (auf einem Ziel-Mac nach dem Download)

```bash
codesign -dv --verbose=4 /Applications/Hosechnopf.app 2>&1 | grep -E "Authority|Runtime"
spctl -a -t exec -vv /Applications/Hosechnopf.app
```

Erwartete Ausgabe:
```
Authority=Developer ID Application: Dein Name (ABCDE12345)
Runtime Version=...
/Applications/Hosechnopf.app: accepted
source=Notarized Developer ID
```
