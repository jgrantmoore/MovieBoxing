import { formatCurrency } from '../utils/formatCurrency';

describe('formatCurrency', () => {
  // Millions is the unit up to a billion - Grant's call, 2026-12-17. These
  // first cases are the decision itself, so a later change that quietly
  // reintroduces $450K or a bare $0 fails here rather than on someone's phone.
  describe('the unit is millions, up to a billion', () => {
    it.each([
      [0, '$0.0M'],
      [1, '$0.0M'],
      [999, '$0.0M'],
      [450_000, '$0.5M'],
      [999_999, '$1.0M'],
      [1_000_000, '$1.0M'],
      [12_300_000, '$12.3M'],
      [608_000_000, '$608.0M'],
      [999_000_000, '$999.0M'],
    ])('formats %p as %p', (input, expected) => {
      expect(formatCurrency(input)).toBe(expected);
    });

    it('switches to billions only at a billion', () => {
      expect(formatCurrency(999_000_000)).toBe('$999.0M');
      expect(formatCurrency(1_000_000_000)).toBe('$1.00B');
      expect(formatCurrency(1_920_000_000)).toBe('$1.92B');
    });

    it('never uses a thousands unit or a bare dollar figure', () => {
      const samples = [0, 1, 999, 1_000, 450_000, 999_999].map(formatCurrency);
      expect(samples.every((s) => s.endsWith('M'))).toBe(true);
    });
  });

  // Critique F4 claims $450,000 is indistinguishable from nothing under this
  // formatter. It is not - that was true only of MovieCard's old hard-coded
  // "$0.0". One decimal of a million resolves to $100,000, so these pin where
  // the real floor is, and stop the claim being repeated from memory again.
  describe('how far below a million it still resolves', () => {
    it.each([
      [449_999, '$0.4M'],
      [450_000, '$0.5M'],
      [250_000, '$0.3M'],
      [100_000, '$0.1M'],
      [50_000, '$0.1M'],
    ])('still distinguishes %p as %p', (input, expected) => {
      expect(formatCurrency(input)).toBe(expected);
    });

    it('collapses to zero only below $50,000', () => {
      expect(formatCurrency(50_000)).toBe('$0.1M');
      expect(formatCurrency(49_999)).toBe('$0.0M');
    });
  });

  describe('zero is a figure, not a placeholder', () => {
    it('renders zero as $0.0M', () => {
      expect(formatCurrency(0)).toBe('$0.0M');
    });

    // A column of box-office numbers should not change shape because one
    // value is missing, so bad input lands on the same string as zero.
    it.each([null, undefined, NaN, Infinity, -Infinity, '', '   ', 'not a figure'])(
      'renders %p as $0.0M rather than a placeholder',
      (input) => {
        expect(formatCurrency(input as number)).toBe('$0.0M');
      },
    );

    it('clamps a negative figure to zero rather than printing "$-5.0M"', () => {
      expect(formatCurrency(-5_000_000)).toBe('$0.0M');
    });
  });

  describe('rounding does not carry into a wrong-looking unit', () => {
    // 999,999,999 / 1e6 rounds to 1000.0, which would print "$1000.0M".
    it('promotes millions to billions rather than printing $1000.0M', () => {
      expect(formatCurrency(999_999_999)).toBe('$1.00B');
      expect(formatCurrency(999_949_999)).toBe('$999.9M');
    });
  });

  // numeric(18,2) and bigint come back from node-postgres as strings unless a
  // type parser is registered. One is, in the API's db.ts - but nothing in this
  // app's types would catch its removal, and the failure would be silent.
  describe('numeric strings from Postgres', () => {
    it.each([
      ['12300000', '$12.3M'],
      ['450000.00', '$0.5M'],
      ['0.00', '$0.0M'],
      ['1920000000', '$1.92B'],
    ])('formats the string %p as %p', (input, expected) => {
      expect(formatCurrency(input)).toBe(expected);
    });
  });
});
