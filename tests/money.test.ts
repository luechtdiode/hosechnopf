import { describe, expect, it } from 'vitest';
import { customerShareCents, formatChf, parseChfToCents, roundChf05Cents } from '../src/domain/money.js';

describe('roundChf05Cents', () => {
  it('rounds to nearest 5 rappen half-up', () => {
    expect(roundChf05Cents(1000)).toBe(1000);
    expect(roundChf05Cents(1002)).toBe(1000);
    expect(roundChf05Cents(1003)).toBe(1005); // 0.025 -> up
    expect(roundChf05Cents(1007)).toBe(1005);
    expect(roundChf05Cents(1008)).toBe(1010);
    expect(roundChf05Cents(0)).toBe(0);
    expect(roundChf05Cents(1)).toBe(0);
    expect(roundChf05Cents(2)).toBe(0);
    expect(roundChf05Cents(3)).toBe(5);
  });

  it('handles negative values by arithmetic rounding', () => {
    expect(roundChf05Cents(-1003)).toBe(-1005);
  });
});

describe('format/parse CHF', () => {
  it('formats cents', () => {
    expect(formatChf(12345)).toBe('123.45');
    expect(formatChf(5)).toBe('0.05');
    expect(formatChf(-205)).toBe('-2.05');
  });
  it('parses chf strings', () => {
    expect(parseChfToCents('123.45')).toBe(12345);
    expect(parseChfToCents('1,20')).toBe(120);
    expect(parseChfToCents("-0.05")).toBe(-5);
  });
});

describe('customerShareCents', () => {
  it('computes commission share exactly in cents', () => {
    expect(customerShareCents(10000, 30)).toBe(7000);
    expect(customerShareCents(9999, 30)).toBe(6999); // rounded to cent
    expect(customerShareCents(1000, 0)).toBe(1000);
    expect(customerShareCents(1000, 100)).toBe(0);
  });
});
