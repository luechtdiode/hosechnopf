import { Component, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, localTodayIso } from './api.service';
import { CustomersViewComponent } from './customers-view.component';
import { AccountingViewComponent } from './accounting-view.component';
import { Overview } from './models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomersViewComponent, AccountingViewComponent],
  templateUrl: './app.component.html'
})
export class AppComponent implements OnInit {
  tab: 'kunden' | 'buchhaltung' = 'kunden';
  overview: Overview | null = null;
  reportDate = localTodayIso();
  error = '';

  @ViewChild(CustomersViewComponent) customersView?: CustomersViewComponent;
  @ViewChild(AccountingViewComponent) accountingView?: AccountingViewComponent;

  constructor(public api: ApiService) {}

  async ngOnInit() {
    if (!this.api.available) {
      this.error = 'Diese App muss über Electron gestartet werden (keine IPC-Brücke gefunden).';
      return;
    }
    await this.loadOverview();
  }

  async loadOverview() {
    try {
      this.overview = await this.api.report.overview(this.reportDate);
    } catch (e) {
      this.error = (e as Error).message;
    }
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
