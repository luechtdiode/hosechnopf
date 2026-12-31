import { Injectable } from '@angular/core';
import { HosechnopfBridge } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  readonly available = typeof (window as unknown as { hosechnopf?: unknown }).hosechnopf !== 'undefined';

  private get bridge(): HosechnopfBridge {
    const w = (window as unknown as { hosechnopf?: HosechnopfBridge });
    if (!w.hosechnopf) throw new Error('Electron-Brücke nicht verfügbar (App über Electron starten).');
    return w.hosechnopf;
  }

  get db() { return this.bridge.db; }
  get customers() { return this.bridge.customers; }
  get items() { return this.bridge.items; }
  get payouts() { return this.bridge.payouts; }
  get report() { return this.bridge.report; }
  get accounts() { return this.bridge.accounts; }
  get booking() { return this.bridge.booking; }
  get journal() { return this.bridge.journal; }
  get writeoffs() { return this.bridge.writeoffs; }

  formatChf(cents: number): string {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(Math.round(cents));
    return `${sign}CHF ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  }

  parseChf(value: string, allowNegative = false): number {
    const s = value.trim().replace(/'/g, '').replace(/\s/g, '').replace(',', '.');
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error('Ungültiger Betrag: ' + value);
    const n = Number(s);
    if (!Number.isFinite(n) || (!allowNegative && n < 0)) throw new Error('Ungültiger Betrag: ' + value);
    return Math.round(n * 100);
  }
}

export function localTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
