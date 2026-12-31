import { TestBed } from '@angular/core/testing';
import { ApiService } from './api.service';

describe('ApiService', () => {
  it('formats and parses CHF amounts', () => {
    TestBed.configureTestingModule({});
    const api = TestBed.inject(ApiService);
    expect(api.formatChf(12345)).toBe('CHF 123.45');
    expect(api.formatChf(5)).toBe('CHF 0.05');
    expect(api.parseChf('12.50')).toBe(1250);
    expect(api.parseChf('12,05')).toBe(1205);
    expect(() => api.parseChf('abc')).toThrow();
  });
});
