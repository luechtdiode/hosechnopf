import type { Customer, Item, Payout } from '../shared/types.js';

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildPayoutCsv(items: Item[], customer: Customer, payout: Payout): string {
  const header = ['ArtikelID', 'KundenNr', 'Kunde', 'Artikel', 'Beschreibung', 'Grösse', 'Preis CHF', 'Kommission %', 'Kundenanteil CHF', 'Abgabedatum', 'Verkaufsdatum', 'Auszahlungsdatum'];
  const lines = [header.join(';')];
  for (const i of items) {
    const share = Math.round((i.priceCents * (100 - i.commissionPct)) / 100) / 100;
    lines.push([
      i.id, customer.customerNumber, `${customer.firstName} ${customer.lastName}`.trim(),
      i.productType, i.description, i.size,
      (i.priceCents / 100).toFixed(2), String(i.commissionPct), share.toFixed(2),
      i.receivedAt ?? '', i.soldAt ?? '', payout.paidAt
    ].map(csvCell).join(';'));
  }
  lines.push([
    '', customer.customerNumber, `${customer.firstName} ${customer.lastName}`.trim(),
    'TOTAL', '', '', (payout.totalSaleCents / 100).toFixed(2), '',
    (payout.amountExactCents / 100).toFixed(2), '', '', payout.paidAt
  ].map(csvCell).join(';'));
  lines.push(`# Ausgezahlt gerundet (CHF 0.05);${(payout.amountPaidCents / 100).toFixed(2)}`);
  return lines.join('\r\n') + '\r\n';
}

/**
 * Legacy BKS adapter (optional): reproduces the .bks key/value header + tab-separated HC00.tmp
 * structure used by the legacy TextMaker/Dokumenten-Assistent integration, without hardcoded paths.
 */
export function buildLegacyBks(
  items: Item[],
  customer: Customer,
  payout: Payout,
  opts: { templateName?: string; docGuid?: string; tmpFileName?: string } = {}
): { bks: string; tmp: string } {
  const docGuid = opts.docGuid ?? '{74F30C55-7225-4B59-B026-2DC84E0B91F8}';
  const tmpName = opts.tmpFileName ?? 'HC00.tmp';
  const header = ['ID', 'Artikel', 'Beschreib', 'Grösse', 'Preis', 'Abgabedatum', 'KundeID', 'Verkauft', 'Verkaufsdatum', 'Komission', 'KundenAnteil'];
  const tmpRows = [header.join('\t')];
  for (const i of items) {
    const shareCents = Math.round((i.priceCents * (100 - i.commissionPct)) / 100);
    tmpRows.push([
      i.id, i.productType, i.description, i.size,
      (i.priceCents / 100).toFixed(2), i.receivedAt ?? '', customer.id,
      1, i.soldAt ?? '', i.commissionPct, (shareCents / 100).toFixed(2)
    ].map((v) => String(v).replace(/[\t\r\n]/g, ' ')).join('\t'));
  }
  const fmt = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
  const bksLines = [
    `DokumentNr=${docGuid}`,
    `TMWIZARD=${opts.templateName ?? 'HC'};${tmpName}`,
    `BKEmpName=${customer.lastName}`,
    `BKEmpVorName=${customer.firstName}`,
    `BKEmpStrasse=${customer.address}`,
    `BK_TOTALPREIS_OBJ=${fmt(payout.totalSaleCents)}`,
    `BK_TOTALERLÖS_OBJ=${fmt(payout.amountPaidCents)}`
  ];
  return { bks: bksLines.join('\r\n') + '\r\n', tmp: tmpRows.join('\r\n') + '\r\n' };
}
