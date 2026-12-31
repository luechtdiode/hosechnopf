import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, localTodayIso } from './api.service';
import {
  AccountBalance,
  AccountClass,
  AccountStatement,
  BookingAccounts,
  ClosingStatus,
  JournalEntry,
  JournalLineInput,
  JournalSide,
  JournalSourceType,
  OpenCreditCustomerGroup,
  OpeningStatus
} from './models';

interface LineDraft {
  accountId: number | null;
  side: JournalSide;
  amount: string;
}

interface AccountNode {
  account: AccountBalance;
  depth: number;
}

@Component({
  selector: 'app-accounting-view',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './accounting-view.component.html'
})
export class AccountingViewComponent implements OnInit {
  accounts: AccountBalance[] = [];
  closingAccounts: AccountBalance[] = [];
  bookingAccounts: BookingAccounts | null = null;
  openingStatus: OpeningStatus | null = null;
  closingStatus: ClosingStatus | null = null;
  journal: JournalEntry[] = [];
  error = '';
  notice = '';
  busy = false;

  subTab: 'journal' | 'guthaben' | 'konten' | 'abschluss' | 'einstellungen' = 'journal';
  readonly today = localTodayIso();

  filter = { from: '', to: '', accountId: null as number | null, search: '' };

  entryForm = { entryDate: localTodayIso(), text: '' };
  lineDrafts: LineDraft[] = [
    { accountId: null, side: 'debit', amount: '' },
    { accountId: null, side: 'credit', amount: '' }
  ];

  accountForm = {
    id: null as number | null,
    name: '',
    accountClass: 'aktiv' as AccountClass,
    parentId: null as number | null,
    openingBalance: '0.00',
    isGroup: false
  };

  statementAccountId: number | null = null;
  statementFrom = '';
  statementTo = '';
  statement: AccountStatement | null = null;

  abschlussDate = localTodayIso();

  configForm: BookingAccounts = {
    cashAccountId: 0,
    customerCreditAccountId: 0,
    commissionAccountId: 0,
    openingBalanceAccountId: 0,
    writeOffAccountId: 0,
    profitCarryforwardAccountId: 0
  };

  openingDate = localTodayIso();
  closingCarryforwardId = 0;

  openCredits: OpenCreditCustomerGroup[] = [];
  creditSearch = '';
  selectedItemIds = new Set<number>();
  expandedCustomerIds = new Set<number>();
  writeOffForm = {
    writtenOffAt: localTodayIso(),
    accountId: 0,
    note: ''
  };

  @Output() changed = new EventEmitter<void>();

  constructor(public api: ApiService) {}

  async ngOnInit() {
    await this.load();
  }

  async reload() {
    this.statementAccountId = null;
    this.statement = null;
    this.closingStatus = null;
    this.closingAccounts = [];
    this.closingCarryforwardId = 0;
    this.accountForm = { id: null, name: '', accountClass: 'aktiv', parentId: null, openingBalance: '0.00', isGroup: false };
    this.selectedItemIds.clear();
    this.expandedCustomerIds.clear();
    this.filter = { from: '', to: '', accountId: null, search: '' };
    this.entryForm = { entryDate: localTodayIso(), text: '' };
    this.lineDrafts = [
      { accountId: null, side: 'debit', amount: '' },
      { accountId: null, side: 'credit', amount: '' }
    ];
    await this.load();
    if (this.subTab === 'abschluss') await this.loadAbschluss();
  }

  chf(cents: number) { return this.api.formatChf(cents); }

  private cleanError(e: unknown): string {
    const msg = (e as { message?: string })?.message ?? String(e);
    return msg.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }

  async load() {
    try {
      this.error = '';
      const [accounts, booking, openingStatus, journal, openCredits] = await Promise.all([
        this.api.accounts.balances(),
        this.api.booking.getConfig(),
        this.api.journal.openingStatus(),
        this.api.journal.list(this.buildFilter()),
        this.api.writeoffs.list()
      ]);
      this.accounts = accounts;
      this.bookingAccounts = booking;
      this.openingStatus = openingStatus;
      this.journal = journal;
      this.openCredits = openCredits;
      this.configForm = { ...booking };
      const postableIds = new Set(accounts.filter((a) => !a.isGroup).map((a) => a.id));
      if (!postableIds.has(this.writeOffForm.accountId)) this.writeOffForm.accountId = booking.writeOffAccountId;
      const validOpenIds = new Set<number>();
      for (const g of openCredits) for (const it of g.items) validOpenIds.add(it.itemId);
      this.selectedItemIds = new Set(Array.from(this.selectedItemIds).filter((id) => validOpenIds.has(id)));
      if (this.statementAccountId != null) await this.loadStatement();
      if (this.subTab === 'abschluss') await this.loadAbschluss();
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  private buildFilter() {
    return {
      from: this.filter.from || undefined,
      to: this.filter.to || undefined,
      accountId: this.filter.accountId ?? undefined,
      search: this.filter.search || undefined
    };
  }

  async applyFilter() {
    try {
      this.error = '';
      this.journal = await this.api.journal.list(this.buildFilter());
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  resetFilter() {
    this.filter = { from: '', to: '', accountId: null, search: '' };
    void this.applyFilter();
  }

  get postableAccounts(): AccountBalance[] {
    return this.accounts.filter((a) => !a.isGroup).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  accountName(id: number | null): string {
    if (id == null) return '—';
    return this.accounts.find((a) => a.id === id)?.name ?? `Konto #${id}`;
  }

  accountClassLabel(cls: AccountClass): string {
    switch (cls) {
      case 'aktiv': return 'Aktiv';
      case 'passiv': return 'Passiv';
      case 'aufwand': return 'Aufwand';
      case 'ertrag': return 'Ertrag';
    }
  }

  sourceTypeLabel(t: JournalSourceType): string {
    switch (t) {
      case 'manual': return 'Manuell';
      case 'sale': return 'Verkauf';
      case 'payout': return 'Auszahlung';
      case 'opening': return 'Eröffnung';
      case 'storno': return 'Storno';
      case 'mdb_import': return 'MDB-Import';
      case 'adjustment': return 'Ausgleich';
      case 'writeoff': return 'Abschreibung';
      case 'closing': return 'Bilanzabschluss';
    }
  }

  // ---------- Offene Kundenguthaben & Abschreibung ----------

  get filteredOpenCredits(): OpenCreditCustomerGroup[] {
    const q = this.creditSearch.trim().toLowerCase();
    if (!q) return this.openCredits;
    return this.openCredits
      .map((g) => {
        const customerMatches =
          g.customerName.toLowerCase().includes(q) ||
          String(g.customerNumber).includes(q);
        if (customerMatches) return g;
        const items = g.items.filter(
          (it) =>
            it.productType.toLowerCase().includes(q) ||
            it.description.toLowerCase().includes(q) ||
            String(it.itemId).includes(q)
        );
        const totalShareCents = items.reduce((s, it) => s + it.customerShareCents, 0);
        return { ...g, items, itemCount: items.length, totalShareCents };
      })
      .filter((g) => g.items.length > 0);
  }

  get openCreditsTotalCents(): number {
    return this.openCredits.reduce((s, g) => s + g.totalShareCents, 0);
  }

  get totalOpenItemCount(): number {
    return this.openCredits.reduce((s, g) => s + g.items.length, 0);
  }

  get selectedItemIdList(): number[] {
    return Array.from(this.selectedItemIds).sort((a, b) => a - b);
  }

  get selectedTotalCents(): number {
    let sum = 0;
    for (const g of this.openCredits) {
      for (const it of g.items) {
        if (this.selectedItemIds.has(it.itemId)) sum += it.customerShareCents;
      }
    }
    return sum;
  }

  get selectedCustomerCount(): number {
    const ids = new Set<number>();
    for (const g of this.openCredits) {
      if (g.items.some((it) => this.selectedItemIds.has(it.itemId))) ids.add(g.customerId);
    }
    return ids.size;
  }

  isItemSelected(itemId: number): boolean {
    return this.selectedItemIds.has(itemId);
  }

  toggleItem(itemId: number, checked: boolean) {
    if (checked) this.selectedItemIds.add(itemId);
    else this.selectedItemIds.delete(itemId);
  }

  isGroupSelected(g: OpenCreditCustomerGroup): boolean {
    return g.items.length > 0 && g.items.every((it) => this.selectedItemIds.has(it.itemId));
  }

  toggleGroup(g: OpenCreditCustomerGroup, checked: boolean) {
    for (const it of g.items) this.toggleItem(it.itemId, checked);
  }

  get allVisibleSelected(): boolean {
    const vis = this.filteredOpenCredits;
    return vis.length > 0 && vis.every((g) => this.isGroupSelected(g));
  }

  toggleAllVisible(checked: boolean) {
    for (const g of this.filteredOpenCredits) this.toggleGroup(g, checked);
  }

  isExpanded(customerId: number): boolean {
    return this.expandedCustomerIds.has(customerId);
  }

  toggleExpanded(customerId: number) {
    if (this.expandedCustomerIds.has(customerId)) this.expandedCustomerIds.delete(customerId);
    else this.expandedCustomerIds.add(customerId);
  }

  writeOffAccountName(): string {
    return this.accountName(this.writeOffForm.accountId || this.bookingAccounts?.writeOffAccountId || null);
  }

  async executeWriteOff(opts: { all?: boolean; itemIds?: number[] }, label: string) {
    const date = this.writeOffForm.writtenOffAt;
    if (!date) { this.error = 'Bitte ein Abschreibungsdatum wählen.'; return; }
    const targetAccountId = this.writeOffForm.accountId || this.bookingAccounts?.writeOffAccountId;
    if (!targetAccountId) { this.error = 'Bitte ein Gegenkonto für die Abschreibung wählen.'; return; }
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const res = await this.api.writeoffs.create({
        all: opts.all,
        itemIds: opts.itemIds,
        writtenOffAt: date,
        accountId: targetAccountId,
        note: this.writeOffForm.note.trim() || undefined
      });
      this.notice = res.journalEntry
        ? `${label} abgeschrieben: ${this.chf(res.totalShareCents)} (${res.itemIds.length} Artikel, ${res.customerIds.length} Kunden), Buchung #${res.journalEntry.id}. Rückgängig per Storno im Journal.`
        : `${label} abgeschrieben: ${this.chf(res.totalShareCents)} (${res.itemIds.length} Artikel).`;
      await this.load();
      this.changed.emit();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  async writeOffSelected() {
    const ids = this.selectedItemIdList;
    if (ids.length === 0) return;
    const target = this.writeOffAccountName();
    if (!confirm(`Ausgewählte Kundenguthaben abschreiben (${ids.length} Artikel, Kundenanteil ${this.chf(this.selectedTotalCents)})?\n\nBuchung am ${this.writeOffForm.writtenOffAt}: Soll Kundenkreditoren / Haben ${target}.\nKeine Geldzahlung — Artikel sind danach nicht mehr auszahlbar.`)) return;
    await this.executeWriteOff({ itemIds: ids }, 'Selektierte Guthaben');
  }

  async writeOffGroup(g: OpenCreditCustomerGroup) {
    if (!confirm(`Alle offenen Guthaben von ${g.customerName} abschreiben (${g.itemCount} Artikel, ${this.chf(g.totalShareCents)})?\n\nBuchung am ${this.writeOffForm.writtenOffAt}: Soll Kundenkreditoren / Haben ${this.writeOffAccountName()}.`)) return;
    await this.executeWriteOff({ itemIds: g.items.map((it) => it.itemId) }, `Guthaben von ${g.customerName}`);
  }

  async writeOffAll() {
    if (this.openCredits.length === 0) return;
    if (!confirm(`ALLE offenen Kundenguthaben abschreiben (${this.totalOpenItemCount} Artikel, ${this.openCredits.length} Kunden, exakt ${this.chf(this.openCreditsTotalCents)})?\n\nBuchung am ${this.writeOffForm.writtenOffAt}: Soll Kundenkreditoren / Haben ${this.writeOffAccountName()}.\nDieser Vorgang kann über Storno des Journalbelegs rückgängig gemacht werden.`)) return;
    await this.executeWriteOff({ all: true }, 'Alle offenen Guthaben');
  }

  isFamilyMatch(aClass: AccountClass, bClass: AccountClass): boolean {
    const fa = aClass === 'aktiv' || aClass === 'passiv' ? 'bilanz' : 'erfolg';
    const fb = bClass === 'aktiv' || bClass === 'passiv' ? 'bilanz' : 'erfolg';
    return fa === fb;
  }

  get parentOptions(): AccountBalance[] {
    const selfId = this.accountForm.id;
    const exclude = new Set<number>();
    if (selfId != null) {
      exclude.add(selfId);
      let changed = true;
      while (changed) {
        changed = false;
        for (const a of this.accounts) {
          if (a.parentId != null && exclude.has(a.parentId) && !exclude.has(a.id)) {
            exclude.add(a.id);
            changed = true;
          }
        }
      }
    }
    return this.accounts
      .filter((a) => !exclude.has(a.id) && this.isFamilyMatch(this.accountForm.accountClass, a.accountClass))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  onAccountClassChange() {
    if (this.accountForm.parentId != null && !this.parentOptions.some((p) => p.id === this.accountForm.parentId)) {
      this.accountForm.parentId = null;
    }
  }

  // ---------- Kontenbaum ----------

  treeNodes(): AccountNode[] {
    const byParent = new Map<number | null, AccountBalance[]>();
    const ids = new Set(this.accounts.map((a) => a.id));
    for (const a of this.accounts) {
      const p = a.parentId != null && ids.has(a.parentId) && a.parentId !== a.id ? a.parentId : null;
      const arr = byParent.get(p) ?? [];
      arr.push(a);
      byParent.set(p, arr);
    }
    for (const arr of byParent.values()) arr.sort((x, y) => x.name.localeCompare(y.name, 'de'));
    const out: AccountNode[] = [];
    const visited = new Set<number>();
    const walk = (parent: number | null, depth: number) => {
      for (const a of byParent.get(parent) ?? []) {
        if (visited.has(a.id)) continue;
        visited.add(a.id);
        out.push({ account: a, depth });
        walk(a.id, depth + 1);
      }
    };
    walk(null, 0);
    for (const a of this.accounts) {
      if (!visited.has(a.id)) out.push({ account: a, depth: 0 });
    }
    return out;
  }

  addLine() {
    this.lineDrafts.push({ accountId: null, side: 'credit', amount: '' });
  }

  removeLine(index: number) {
    if (this.lineDrafts.length <= 2) return;
    this.lineDrafts.splice(index, 1);
  }

  draftTotals(): { debitCents: number; creditCents: number; error: string } {
    let debitCents = 0;
    let creditCents = 0;
    try {
      for (const l of this.lineDrafts) {
        if (!l.amount.trim()) continue;
        const cents = this.api.parseChf(l.amount);
        if (cents <= 0) return { debitCents, creditCents, error: 'Beträge müssen grösser als CHF 0.00 sein.' };
        if (l.side === 'debit') debitCents += cents;
        else creditCents += cents;
      }
      return { debitCents, creditCents, error: '' };
    } catch (e) {
      return { debitCents, creditCents, error: (e as Error).message };
    }
  }

  canSubmitEntry(): boolean {
    const t = this.draftTotals();
    return !!this.entryForm.entryDate && !!this.entryForm.text.trim() && !t.error && t.debitCents > 0 && t.debitCents === t.creditCents;
  }

  async createJournalEntry() {
    if (!this.canSubmitEntry()) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const lines: JournalLineInput[] = [];
      for (const l of this.lineDrafts) {
        if (!l.amount.trim() && l.accountId == null) continue;
        if (l.accountId == null) throw new Error('Bitte für jede ausgefüllte Zeile ein Konto wählen.');
        lines.push({ accountId: l.accountId, side: l.side, amountCents: this.api.parseChf(l.amount) });
      }
      const created = await this.api.journal.create({ entryDate: this.entryForm.entryDate, text: this.entryForm.text.trim(), lines });
      this.entryForm.text = '';
      this.lineDrafts = [
        { accountId: null, side: 'debit', amount: '' },
        { accountId: null, side: 'credit', amount: '' }
      ];
      this.notice = `Buchung #${created.id} über ${this.chf(created.debitTotalCents)} erfasst.`;
      await this.load();
      this.changed.emit();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  async stornoEntry(entry: JournalEntry) {
    if (!confirm(`Buchung #${entry.id} („${entry.text}“, ${this.chf(entry.debitTotalCents)}) per Gegenbuchung stornieren?`)) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const storno = await this.api.journal.storno(entry.id);
      this.notice = `Stornobuchung #${storno.id} für Beleg #${entry.id} erstellt.`;
      await this.load();
      this.changed.emit();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  // ---------- Konten CRUD & Auszug ----------

  resetAccountForm() {
    this.accountForm = { id: null, name: '', accountClass: 'aktiv', parentId: null, openingBalance: '0.00', isGroup: false };
  }

  editAccount(a: AccountBalance) {
    this.accountForm = {
      id: a.id,
      name: a.name,
      accountClass: a.accountClass,
      parentId: a.parentId,
      openingBalance: (a.openingBalanceCents / 100).toFixed(2),
      isGroup: a.isGroup
    };
  }

  async saveAccount() {
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const openingBalanceCents = this.api.parseChf(this.accountForm.openingBalance || '0', true);
      const payload = {
        name: this.accountForm.name,
        accountClass: this.accountForm.accountClass,
        parentId: this.accountForm.parentId,
        openingBalanceCents,
        isGroup: this.accountForm.isGroup
      };
      if (this.accountForm.id != null) {
        await this.api.accounts.update(this.accountForm.id, payload);
        this.notice = 'Konto aktualisiert.';
      } else {
        await this.api.accounts.create(payload);
        this.notice = 'Konto angelegt.';
      }
      this.resetAccountForm();
      await this.load();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  async removeAccount(a: AccountBalance) {
    if (!confirm(`Konto „${a.name}“ wirklich löschen? (nur möglich ohne Buchungen und Unterkonti)`)) return;
    try {
      this.error = '';
      await this.api.accounts.remove(a.id);
      if (this.statementAccountId === a.id) { this.statementAccountId = null; this.statement = null; }
      await this.load();
      this.notice = 'Konto gelöscht.';
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  showStatement(a: AccountBalance) {
    this.statementAccountId = a.id;
    this.statementFrom = '';
    this.statementTo = '';
    this.statement = null;
    this.notice = `Kontoauszug „${a.name}“ wird geladen …`;
    void this.loadStatement();
  }

  closeStatement() {
    this.statementAccountId = null;
    this.statement = null;
    this.statementFrom = '';
    this.statementTo = '';
  }

  onStatementAccountChange(accountId: number | null) {
    if (accountId == null) return;
    this.statementAccountId = accountId;
    this.statement = null;
    void this.loadStatement();
  }

  async loadStatement() {
    if (this.statementAccountId == null) return;
    try {
      this.error = '';
      this.statement = await this.api.journal.statement(this.statementAccountId, {
        from: this.statementFrom || undefined,
        to: this.statementTo || undefined
      });
      const n = this.statement.rows.length;
      this.notice = `Kontoauszug „${this.statement.account.name}“: ${n} Belegzeile${n === 1 ? '' : 'n'}.`;
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  // ---------- Abschluss ----------

  async loadAbschluss() {
    try {
      this.error = '';
      const [balances, status] = await Promise.all([
        this.api.accounts.balances({ to: this.abschlussDate || undefined }),
        this.api.journal.closingStatus(this.abschlussDate || undefined)
      ]);
      this.closingAccounts = balances;
      this.closingStatus = status;
      if (!this.closingCarryforwardId) this.closingCarryforwardId = this.configForm.profitCarryforwardAccountId;
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  async createClosing() {
    if (!this.abschlussDate) { this.error = 'Bitte ein Abschlussdatum wählen.'; return; }
    const status = this.closingStatus;
    const msg = status?.existingEntryId != null
      ? `Für ${this.abschlussDate} besteht bereits Abschlussbeleg #${status.existingEntryId}. Im Journal stornieren und neu buchen?`
      : `Bilanzabschluss per ${this.abschlussDate} buchen (Gewinn/Verlust ${this.chf(this.gewinnCents)} auf Gewinnvortrag)?`;
    if (!confirm(msg)) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const entry = await this.api.journal.createClosing(this.abschlussDate, this.closingCarryforwardId || undefined);
      this.notice = `Abschlussbeleg #${entry.id} (${this.chf(entry.debitTotalCents)}) gebucht.`;
      await this.load();
      this.changed.emit();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  nonGroup(cls: AccountClass): AccountBalance[] {
    return this.closingAccounts.filter((a) => a.accountClass === cls && !a.isGroup);
  }

  sumHaben(cls: AccountClass): number {
    return -this.nonGroup(cls).reduce((s, a) => s + a.balanceCents, 0);
  }

  sumSoll(cls: AccountClass): number {
    return this.nonGroup(cls).reduce((s, a) => s + a.balanceCents, 0);
  }

  get ertragTotal(): number { return this.sumHaben('ertrag'); }
  get aufwandTotal(): number { return this.sumSoll('aufwand'); }
  get gewinnCents(): number { return this.ertragTotal - this.aufwandTotal; }
  get aktivTotal(): number { return this.sumSoll('aktiv'); }
  get passivTotal(): number { return this.sumHaben('passiv'); }

  // ---------- Einstellungen & Eröffnung ----------

  async saveBookingConfig() {
    this.busy = true;
    this.error = '';
    try {
      this.bookingAccounts = await this.api.booking.updateConfig({ ...this.configForm });
      this.configForm = { ...this.bookingAccounts };
      this.notice = 'Standardkonten gespeichert.';
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }

  async createOpening() {
    if (!confirm(`Eröffnungsbeleg über ${this.chf(this.openingStatus?.amountCents ?? 0)} für offene Kundenguthaben buchen?`)) return;
    this.busy = true;
    this.error = '';
    this.notice = '';
    try {
      const entry = await this.api.journal.createOpening(this.openingDate || undefined);
      this.notice = `Eröffnungsbeleg #${entry.id} (${this.chf(entry.debitTotalCents)}) gebucht.`;
      await this.load();
      this.changed.emit();
    } catch (e) {
      this.error = this.cleanError(e);
    } finally {
      this.busy = false;
    }
  }
}
