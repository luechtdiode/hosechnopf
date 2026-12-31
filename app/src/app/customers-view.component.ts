import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, localTodayIso } from './api.service';
import { Account, Customer, Item, ItemStatus, Payout, PayoutPreview } from './models';

interface CustomerForm {
  customerNumber: string;
  lastName: string;
  firstName: string;
  address: string;
  phone: string;
  commissionPct: string;
}

interface ItemForm {
  productType: string;
  description: string;
  size: string;
  price: string;
  commissionPct: string;
  receivedAt: string;
  count: string;
}

@Component({
  selector: 'app-customers-view',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './customers-view.component.html'
})
export class CustomersViewComponent implements OnInit {
  customers: Customer[] = [];
  selectedCustomer: Customer | null = null;
  search = '';
  loading = false;
  error = '';

  customerForm: CustomerForm = this.emptyCustomerForm();
  itemTab: ItemStatus = 'available';
  items: Item[] = [];
  selectedItemIds = new Set<number>();
  editingItemId: number | null = null;
  payouts: Payout[] = [];
  preview: PayoutPreview | null = null;

  itemForm: ItemForm = this.emptyItemForm();
  accounts: Account[] = [];
  saleDate = localTodayIso();
  salePaymentAccountId: number | null = null;
  payoutDate = localTodayIso();
  payoutPaymentAccountId: number | null = null;
  get today() { return localTodayIso(); }

  @Output() changed = new EventEmitter<void>();

  constructor(public api: ApiService) {}

  async ngOnInit() {
    await this.reload();
  }

  async reload() {
    this.selectedCustomer = null;
    this.items = [];
    this.selectedItemIds.clear();
    this.payouts = [];
    this.preview = null;
    this.editingItemId = null;
    this.customerForm = this.emptyCustomerForm();
    this.itemForm = this.emptyItemForm();
    this.salePaymentAccountId = null;
    this.payoutPaymentAccountId = null;
    await this.loadCustomers();
    try {
      const [accounts, cfg] = await Promise.all([this.api.accounts.list(), this.api.booking.getConfig()]);
      this.accounts = accounts.filter((a) => !a.isGroup);
      if (this.salePaymentAccountId == null) this.salePaymentAccountId = cfg.cashAccountId;
      if (this.payoutPaymentAccountId == null) this.payoutPaymentAccountId = cfg.cashAccountId;
    } catch {
      // Buchhaltungs-Defaults sind optional für die reine Kundenansicht
    }
  }

  private run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    this.loading = true;
    this.error = '';
    return fn().catch((e: unknown) => {
      const msg = (e as { message?: string })?.message ?? String(e);
      this.error = msg.replace(/^Error invoking remote method '[^']+': Error: /, '');
      return undefined;
    }).finally(() => { this.loading = false; });
  }

  emptyCustomerForm(): CustomerForm {
    return { customerNumber: String(this.customers.reduce((m, c) => Math.max(m, c.customerNumber), 0) + 1), lastName: '', firstName: '', address: '', phone: '', commissionPct: '30' };
  }

  emptyItemForm(commission = 30): ItemForm {
    return { productType: '', description: '', size: '', price: '', commissionPct: String(commission), receivedAt: this.today, count: '1' };
  }

  chf(cents: number) { return this.api.formatChf(cents); }

  loadCustomers(): Promise<void | undefined> {
    return this.run(async () => {
      this.customers = await this.api.customers.list(this.search || undefined);
      if (this.selectedCustomer) {
        const found = this.customers.find((c) => c.id === this.selectedCustomer!.id);
        this.selectedCustomer = found ?? null;
      }
    });
  }

  selectCustomer(c: Customer) {
    this.selectedCustomer = c;
    this.customerForm = {
      customerNumber: String(c.customerNumber),
      lastName: c.lastName,
      firstName: c.firstName,
      address: c.address,
      phone: c.phone,
      commissionPct: String(c.commissionPct)
    };
    this.itemForm = this.emptyItemForm(c.commissionPct);
    this.editingItemId = null;
    this.preview = null;
    this.selectedItemIds.clear();
    void this.reloadCustomerData();
  }

  newCustomer() {
    this.selectedCustomer = null;
    this.items = [];
    this.payouts = [];
    const next = this.customers.reduce((m, c) => Math.max(m, c.customerNumber), 0) + 1;
    this.customerForm = { customerNumber: String(next), lastName: '', firstName: '', address: '', phone: '', commissionPct: '30' };
  }

  saveCustomer() {
    return this.run(async () => {
      const input = {
        customerNumber: Number(this.customerForm.customerNumber),
        lastName: this.customerForm.lastName,
        firstName: this.customerForm.firstName,
        address: this.customerForm.address,
        phone: this.customerForm.phone,
        commissionPct: Number(this.customerForm.commissionPct || 30)
      };
      if (!Number.isFinite(input.customerNumber)) throw new Error('Kundennummer muss eine Zahl sein.');
      let saved: Customer;
      if (this.selectedCustomer) {
        saved = await this.api.customers.update(this.selectedCustomer.id, input);
      } else {
        saved = await this.api.customers.create(input);
      }
      await this.loadCustomers();
      this.selectCustomer(saved);
      this.changed.emit();
    });
  }

  deleteCustomer() {
    if (!this.selectedCustomer) return;
    const c = this.selectedCustomer;
    if (!confirm(`Kunde ${c.firstName} ${c.lastName} wirklich löschen?`)) return;
    void this.run(async () => {
      await this.api.customers.remove(c.id);
      this.selectedCustomer = null;
      this.customerForm = this.emptyCustomerForm();
      await this.loadCustomers();
      this.changed.emit();
    });
  }

  reloadCustomerData() {
    const c = this.selectedCustomer;
    if (!c) return Promise.resolve();
    return this.run(async () => {
      this.items = await this.api.items.list(c.id, this.itemTab);
      this.payouts = await this.api.payouts.list(c.id);
      this.selectedItemIds = new Set(this.items.map((i) => i.id));
      await this.refreshPreview();
    });
  }

  setItemTab(tab: ItemStatus) {
    this.itemTab = tab;
    this.editingItemId = null;
    this.preview = null;
    this.selectedItemIds.clear();
    void this.reloadCustomerData();
  }

  editItem(i: Item) {
    this.editingItemId = i.id;
    this.itemForm = {
      productType: i.productType,
      description: i.description,
      size: i.size,
      price: (i.priceCents / 100).toFixed(2),
      commissionPct: String(i.commissionPct),
      receivedAt: i.receivedAt ?? this.today,
      count: '1'
    };
    this.itemTab = 'available';
  }

  cancelEdit() {
    this.editingItemId = null;
    this.itemForm = this.emptyItemForm(this.selectedCustomer?.commissionPct ?? 30);
  }

  saveItem() {
    const c = this.selectedCustomer;
    if (!c) return;
    void this.run(async () => {
      const priceCents = this.api.parseChf(this.itemForm.price);
      const base = {
        productType: this.itemForm.productType,
        description: this.itemForm.description,
        size: this.itemForm.size,
        priceCents,
        commissionPct: Number(this.itemForm.commissionPct || 30),
        receivedAt: this.itemForm.receivedAt || null
      };
      if (this.editingItemId) {
        await this.api.items.update(this.editingItemId, base);
        this.cancelEdit();
      } else {
        const count = Number(this.itemForm.count || 1);
        await this.api.items.create(c.id, count, base);
        this.itemForm = { ...this.emptyItemForm(c.commissionPct), productType: this.itemForm.productType };
      }
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  deleteItem(i: Item) {
    if (!confirm(`Artikel "${i.productType}" wirklich löschen?`)) return;
    void this.run(async () => {
      await this.api.items.remove(i.id);
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  sellItem(i: Item) {
    void this.run(async () => {
      await this.api.items.sell(i.id, this.saleDate || undefined, this.salePaymentAccountId ?? undefined);
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  undoSale(i: Item) {
    void this.run(async () => {
      await this.api.items.undoSale(i.id);
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  toggleItem(id: number, checked: boolean) {
    if (checked) this.selectedItemIds.add(id);
    else this.selectedItemIds.delete(id);
    this.preview = null;
  }

  selectAllItems(checked: boolean) {
    this.selectedItemIds = checked ? new Set(this.items.map((i) => i.id)) : new Set();
    this.preview = null;
  }

  selectedIds(): number[] {
    return this.items.map((i) => i.id).filter((id) => this.selectedItemIds.has(id));
  }

  previewSelected() {
    const ids = this.selectedIds();
    if (ids.length === 0) return;
    void this.run(async () => {
      this.preview = await this.api.payouts.preview(ids);
    });
  }

  private async refreshPreview() {
    const ids = this.selectedIds();
    if (this.itemTab === 'sold' && ids.length > 0) {
      this.preview = await this.api.payouts.preview(ids);
    } else {
      this.preview = null;
    }
  }

  payoutSelected() {
    const c = this.selectedCustomer;
    const ids = this.selectedIds();
    if (!c || ids.length === 0) return;
    const p = this.preview;
    const msg = p
      ? `Auszahlung an ${c.firstName} ${c.lastName}?\n${p.itemCount} Artikel, exakt ${this.chf(p.amountExactCents)}, gerundet ${this.chf(p.amountPaidCents)}.`
      : `${ids.length} Artikel auszahlen?`;
    if (!confirm(msg)) return;
    void this.run(async () => {
      await this.api.payouts.create(c.id, ids, this.payoutDate || this.today, 'Auszahlung aus App', this.payoutPaymentAccountId ?? undefined);
      this.preview = null;
      this.selectedItemIds.clear();
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  undoPayout(p: Payout) {
    if (!confirm(`Abrechnung vom ${p.paidAt} über ${this.chf(p.amountPaidCents)} (${p.itemCount} Artikel) rückgängig machen?`)) return;
    void this.run(async () => {
      await this.api.payouts.undo(p.id);
      await this.reloadCustomerData();
      this.changed.emit();
    });
  }

  exportPayout(p: Payout, format: 'csv' | 'bks') {
    void this.run(async () => {
      const res = await this.api.payouts.export(p.id, format);
      if (res.saved && res.files) this.error = '';
    });
  }

  itemShareCents(i: Item): number {
    return Math.round((i.priceCents * (100 - i.commissionPct)) / 100);
  }

  trackById(_: number, obj: { id: number }) { return obj.id; }
}
