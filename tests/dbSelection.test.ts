import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { DEV_SAMPLE_FILENAME, isDevSampleFile, resolveStartupDbDecision } from '../src/main/dbSelection.js';

describe('DB-Auswahl beim Start (Dev vs. Distributable)', () => {
  const devSample = path.resolve('/projekt/db', DEV_SAMPLE_FILENAME);

  it('npm start (nicht packaged) nutzt standardmäßig den anonymisierten Testbestand, auch wenn ein zuletzt genutzter Pfad existiert', () => {
    const decision = resolveStartupDbDecision({
      isPackaged: false,
      envDb: undefined,
      devSamplePath: devSample,
      lastDbPath: '/daten/real.sqlite',
      lastDbExists: () => true
    });
    expect(decision).toEqual({ kind: 'open', file: devSample });
  });

  it('HOSECHNOPF_DB überschreibt den Standard in Dev und Packaged', () => {
    expect(resolveStartupDbDecision({
      isPackaged: false,
      envDb: '/tmp/custom.sqlite',
      devSamplePath: devSample,
      lastDbPath: null,
      lastDbExists: () => false
    })).toEqual({ kind: 'open', file: path.resolve('/tmp/custom.sqlite') });

    expect(resolveStartupDbDecision({
      isPackaged: true,
      envDb: '/tmp/custom.sqlite',
      devSamplePath: devSample,
      lastDbPath: null,
      lastDbExists: () => false
    })).toEqual({ kind: 'open', file: path.resolve('/tmp/custom.sqlite') });
  });

  it('Distributable ohne gespeicherten Pfad öffnet niemals den Testbestand, sondern verlangt Dialog', () => {
    const decision = resolveStartupDbDecision({
      isPackaged: true,
      envDb: undefined,
      devSamplePath: devSample,
      lastDbPath: null,
      lastDbExists: () => false
    });
    expect(decision).toEqual({ kind: 'prompt' });
  });

  it('Distributable ignoriert einen nicht mehr existierenden zuletzt genutzten Pfad und verlangt Dialog', () => {
    const decision = resolveStartupDbDecision({
      isPackaged: true,
      devSamplePath: devSample,
      lastDbPath: '/geloescht/hosechnopf.sqlite',
      lastDbExists: () => false
    });
    expect(decision).toEqual({ kind: 'prompt' });
  });

  it('Distributable öffnet eine bereits explizit gewählte, existierende Datenbank erneut', () => {
    const decision = resolveStartupDbDecision({
      isPackaged: true,
      devSamplePath: devSample,
      lastDbPath: '/Users/x/Dokumente/meine-hosechnopf.sqlite',
      lastDbExists: (f) => f === path.resolve('/Users/x/Dokumente/meine-hosechnopf.sqlite')
    });
    expect(decision).toEqual({ kind: 'open', file: path.resolve('/Users/x/Dokumente/meine-hosechnopf.sqlite') });
  });

  it('erkennt den anonymisierten Testbestand am Dateinamen', () => {
    expect(isDevSampleFile('/projekt/db/dev-anonym.sqlite')).toBe(true);
    expect(isDevSampleFile('/projekt/db/DEV-ANONYM.sqlite')).toBe(true);
    expect(isDevSampleFile('/Users/x/hosechnopf.sqlite')).toBe(false);
  });
});
