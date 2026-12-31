import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';
import { isValidIsoDate } from '../src/domain/accounting.js';

describe('accounting & accounts rules', () => {
  it('seeds default booking accounts and books balanced journal entries with lines', () => {
    const s = new Store(openDatabase(':memory:'));
    expect(s.listAccounts()).toHaveLength(6);
    expect(s.getBookingAccounts().writeOffAccountId).toBeGreaterThan(0);
    const cfg = s.getBookingAccounts();
    expect(cfg.cashAccountId).toBeGreaterThan(0);

    const komp = s.createAccount({ name: 'Miete', accountClass: 'aufwand', parentId: null });
    const j = s.createJournalEntry({
      entryDate: '2026-01-02',
      text: 'Miete Januar',
      lines: [
        { accountId: komp.id, side: 'debit', amountCents: 50000 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 50000 }
      ]
    });
    expect(j.debitTotalCents).toBe(50000);
    expect(j.creditTotalCents).toBe(50000);
    expect(j.lines).toHaveLength(2);
    expect(s.listJournalEntries()[0].id).toBe(j.id);

    const balances = new Map(s.getAccountBalances().map((b) => [b.id, b]));
    expect(balances.get(komp.id)?.balanceCents).toBe(50000);
    expect(balances.get(cfg.cashAccountId)?.balanceCents).toBe(-50000);

    const stmt = s.getAccountStatement(cfg.cashAccountId);
    expect(stmt.closingBalanceCents).toBe(-50000);
    expect(stmt.rows[0].counterpartNames).toEqual(['Miete']);
  });

  it('rejects invalid or unbalanced journal drafts and non-postable accounts', () => {
    const s = new Store(openDatabase(':memory:'));
    const cfg = s.getBookingAccounts();
    const group = s.createAccount({ name: 'Gruppe', accountClass: 'aktiv', isGroup: true });
    const aktiv2 = s.createAccount({ name: 'Bank PC', accountClass: 'aktiv' });

    expect(() => s.createJournalEntry({
      entryDate: '2026-01-02', text: 'Unsymmetrisch',
      lines: [
        { accountId: aktiv2.id, side: 'debit', amountCents: 100 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 99 }
      ]
    })).toThrow(/unbalanced/);

    expect(() => s.createJournalEntry({
      entryDate: '2026-01-02', text: 'Selbes Konto',
      lines: [
        { accountId: aktiv2.id, side: 'debit', amountCents: 100 },
        { accountId: aktiv2.id, side: 'credit', amountCents: 100 }
      ]
    })).toThrow(/two different accounts/);

    expect(() => s.createJournalEntry({
      entryDate: '2026-02-30', text: 'Ungültiges Datum',
      lines: [
        { accountId: aktiv2.id, side: 'debit', amountCents: 100 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 100 }
      ]
    })).toThrow(/valid YYYY-MM-DD/);

    expect(isValidIsoDate('2026-02-28')).toBe(true);

    expect(() => s.createJournalEntry({
      entryDate: '2026-01-02', text: 'Gruppenkonto',
      lines: [
        { accountId: group.id, side: 'debit', amountCents: 100 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 100 }
      ]
    })).toThrow(/group account/);

    expect(() => s.createJournalEntry({
      entryDate: '2026-01-02', text: '',
      lines: [
        { accountId: aktiv2.id, side: 'debit', amountCents: 100 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 100 }
      ]
    })).toThrow(/text/);
  });

  it('stornos via inverse lines and blocks double storno or storno of storno', () => {
    const s = new Store(openDatabase(':memory:'));
    const cfg = s.getBookingAccounts();
    const e = s.createJournalEntry({
      entryDate: '2026-01-02', text: 'Auslage',
      lines: [
        { accountId: cfg.cashAccountId, side: 'debit', amountCents: 1500 },
        { accountId: cfg.customerCreditAccountId, side: 'credit', amountCents: 1500 }
      ]
    });
    const st = s.stornoJournalEntry(e.id, '2026-01-03');
    expect(st.sourceType).toBe('storno');
    expect(st.stornoOfId).toBe(e.id);
    expect(st.debitTotalCents).toBe(1500);
    expect(s.getJournalEntry(e.id)?.reversedById).toBe(st.id);
    expect(s.getAccountBalances().find((b) => b.id === cfg.cashAccountId)?.balanceCents).toBe(0);

    expect(() => s.stornoJournalEntry(e.id)).toThrow(/already reversed/);
    expect(() => s.stornoJournalEntry(st.id)).toThrow(/cannot be stornoed/);
  });

  it('enforces account hierarchy rules and safe deletion', () => {
    const s = new Store(openDatabase(':memory:'));
    const cfg = s.getBookingAccounts();
    const bilanz = s.createAccount({ name: 'Bilanzgruppe', accountClass: 'aktiv', isGroup: true });
    const bank = s.createAccount({ name: 'Bank', accountClass: 'aktiv', parentId: bilanz.id });
    const erfolg = s.createAccount({ name: 'Erfolggruppe', accountClass: 'ertrag', isGroup: true });

    expect(() => s.updateAccount(bilanz.id, { parentId: bank.id })).toThrow(/cycle/);
    expect(() => s.updateAccount(erfolg.id, { parentId: bank.id })).toThrow(/account family/);
    expect(() => s.createAccount({ name: 'Falscher Parent', accountClass: 'ertrag', parentId: bilanz.id })).toThrow(/account family/);
    expect(() => s.createAccount({ name: 'Typ falsch', accountClass: 'aktiv', accountType: 'Erfolgskonto' })).toThrow(/accountType does not match/);

    expect(() => s.deleteAccount(bilanz.id)).toThrow(/sub-accounts/);
    s.createJournalEntry({
      entryDate: '2026-01-05', text: 'Bankbewegung',
      lines: [
        { accountId: bank.id, side: 'debit', amountCents: 1000 },
        { accountId: cfg.customerCreditAccountId, side: 'credit', amountCents: 1000 }
      ]
    });
    expect(() => s.deleteAccount(bank.id)).toThrow(/has journal entries/);
    expect(() => s.updateAccount(bank.id, { isGroup: true })).toThrow(/cannot become a group account/);

    const leer = s.createAccount({ name: 'Temporär', accountClass: 'passiv' });
    s.deleteAccount(leer.id);
    expect(s.getAccount(leer.id)).toBeUndefined();
  });

  it('previews payout without settling items and undoes sale cleanly', () => {
    const s = new Store(openDatabase(':memory:'));
    const c = s.createCustomer({ customerNumber: 1, lastName: 'A', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [i1, i2] = s.createItems(c.id, 2, { productType: 'X', description: '', size: '', priceCents: 1003, commissionPct: 30, receivedAt: null });
    s.markSold(i1.id, '2026-01-01');
    s.markSold(i2.id, '2026-01-01');
    const prev = s.previewPayout([i1.id, i2.id]);
    expect(prev.itemCount).toBe(2);
    expect(prev.amountExactCents).toBe(1404);
    expect(prev.amountPaidCents).toBe(1405);
    expect(s.listItems(c.id, 'sold')).toHaveLength(2);

    const undone = s.undoSale(i1.id);
    expect(undone.soldAt).toBeNull();
    expect(s.listItems(c.id, 'available')).toHaveLength(1);
  });
});
