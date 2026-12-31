import { Component, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, localTodayIso } from './api.service';
import { CustomersViewComponent } from './customers-view.component';
import { AccountingViewComponent } from './accounting-view.component';
import { DbInfo, Overview } from './models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomersViewComponent, AccountingViewComponent],
  templateUrl: './app.component.html'
})
export class AppComponent implements OnInit {
  tab: 'kunden' | 'buchhaltung' = 'kunden';
  overview: Overview | null = null;
  dbInfo: DbInfo | null = null;
  reportDate = localTodayIso();
  error = '';
  notice = '';

  @ViewChild(CustomersViewComponent) customersView?: CustomersViewComponent;
  @ViewChild(AccountingViewComponent) accountingView?: AccountingViewComponent;

  constructor(public api: ApiService) {}

  async ngOnInit() {
    if (!this.api.available) {
      this.error = 'Diese App muss über Electron gestartet werden (keine IPC-Brücke gefunden).';
      return;
    }
    await this.loadDbInfo();
    await this.loadOverview();
  }

  async loadDbInfo() {
    try {
      this.dbInfo = await this.api.db.info();
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  async loadOverview() {
    try {
      this.error = '';
      this.overview = await this.api.report.overview(this.reportDate);
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  async openDb() {
    try {
      this.error = '';
      this.notice = '';
      const res = await this.api.db.open();
      if (res.opened) await this.afterDbSwitch();
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  async createDb() {
    try {
      this.error = '';
      this.notice = '';
      const res = await this.api.db.newFile();
      if (res.created) await this.afterDbSwitch();
    } catch (e) {
      this.error = this.cleanError(e);
    }
  }

  private async afterDbSwitch() {
    this.overview = null;
    await this.loadDbInfo();
    await this.loadOverview();
    await this.customersView?.reload();
    await this.accountingView?.reload();
    this.notice = `Datenbank gewechselt: ${this.dbInfo?.name ?? ''}`;
  }

  private cleanError(e: unknown): string {
    const msg = (e as { message?: string })?.message ?? String(e);
    return msg.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }

  chf(cents: number) { return this.api.formatChf(cents); }

  onDataChanged() {
    void this.loadOverview();
  }

  switchTab(tab: 'kunden' | 'buchhaltung') {
    this.tab = tab;
    void this.loadOverview();
  }
}
