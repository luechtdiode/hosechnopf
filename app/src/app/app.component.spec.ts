import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  it('creates and switches tabs', async () => {
    (window as unknown as { hosechnopf?: unknown }).hosechnopf = {
      db: {
        info: async () => ({ file: '/tmp/dev-anonym.sqlite', name: 'dev-anonym.sqlite', isDevSample: true }),
        open: async () => ({ opened: false }),
        newFile: async () => ({ created: false })
      },
      report: {
        overview: async () => ({
          date: '2026-01-01', dailyIncomeCents: 0, dailyPayoutsCents: 0, openCreditSalesCents: 0,
          openCreditExactCents: 0, openCreditCount: 0, totalTurnoverCents: 0, cashBalanceCents: 0, dailyCashMovementCents: 0
        })
      },
      customers: { list: async () => [] },
      accounts: { list: async () => [], balances: async () => [] },
      booking: { getConfig: async () => ({ cashAccountId: 1, customerCreditAccountId: 2, commissionAccountId: 3, openingBalanceAccountId: 4, writeOffAccountId: 5, profitCarryforwardAccountId: 6 }) },
      writeoffs: { list: async () => [], create: async () => ({ journalEntry: null, itemIds: [], customerIds: [], totalShareCents: 0 }) },
      journal: { list: async () => [], openingStatus: async () => ({ amountCents: 0, existingEntryId: null }), closingStatus: async () => ({ cutoffDate: '', profitCents: 0, accountCount: 0, existingEntryId: null, hasEntriesAfterCutoff: false }) },
      payouts: { list: async () => [] }
    };
    await TestBed.configureTestingModule({ imports: [AppComponent] }).compileComponents();
    const fixture = TestBed.createComponent(AppComponent);
    await fixture.componentInstance.ngOnInit();
    fixture.detectChanges();
    expect(fixture.componentInstance.tab).toBe('kunden');
    fixture.componentInstance.switchTab('buchhaltung');
    fixture.detectChanges();
    expect(fixture.componentInstance.tab).toBe('buchhaltung');
    delete (window as unknown as { hosechnopf?: unknown }).hosechnopf;
  });
});
