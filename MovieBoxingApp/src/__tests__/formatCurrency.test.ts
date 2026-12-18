import { formatCurrency, describeCurrency, NO_FIGURE } from '../utils/formatCurrency';

describe('formatCurrency', () => {
  describe('the bug this replaced', () => {
    // MovieCard's old formatRevenue returned the literal "$0.0" for anything
    // under a million, so these three were indistinguishable on screen.
    it('tells apart figures that all used to render as "$0.0"', () => {
      const rendered = [0, 450_000, 999_999].map(formatCurrency);
      expect(rendered).toEqual(['$0', '$450K', '$1.0M']);
      expect(new Set(rendered).size).toBe(3);
    });

    // The shared formatter rendered everything in millions, so an empty team
    // total read "$0.0M" - which looks like a broken figure, not a zero.
    it('does not render zero as a fraction of a million', () => {
      expect(formatCurrency(0)).toBe('$0');
      expect(formatCurrency(0)).not.toBe('$0.0M');
    });
  });

  describe('units', () => {
    it.each([
      [0, '$0'],
      [1, '$1'],
      [999, '$999'],
      [1_000, '$1K'],
      [450_000, '$450K'],
      [1_000_000, '$1.0M'],
      [12_300_000, '$12.3M'],
      [608_000_000, '$608.0M'],
      [1_000_000_000, '$1.00B'],
      [1_920_000_000, '$1.92B'],
    ])('formats %p as %p', (input, expected) => {
      expect(formatCurrency(input)).toBe(expected);
    });
  });

  describe('rounding does not carry into a wrong-looking unit', () => {
    // 999,999 / 1000 rounds to 1000, which would print "$1000K".
    it('promotes thousands to millions rather than printing $1000K', () => {
      expect(formatCurrency(999_999)).toBe('$1.0M');
      expect(formatCurrency(999_500)).toBe('$1.0M');
      expect(formatCurrency(999_499)).toBe('$999K');
    });

    it('promotes millions to billions rather than printing $1000.0M', () => {
      expect(formatCurrency(999_999_999)).toBe('$1.00B');
      expect(formatCurrency(999_000_000)).toBe('$999.0M');
    });
  });

  describe('bad input', () => {
    it.each([null, undefined, NaN, Infinity, -Infinity])(
      'renders %p as the no-figure mark',
      (input) => {
        expect(formatCurrency(input as number)).toBe(NO_FIGURE);
      },
    );

    it('clamps a negative figure to zero rather than printing "$-5M"', () => {
      expect(formatCurrency(-5_000_000)).toBe('$0');
    });
  });

  // numeric(18,2) and bigint come back from node-postgres as strings unless a
  // type parser is registered. One is, in the API's db.ts - but nothing in this
  // app's types would catch its removal, and the failure would be silent.
  describe('numeric strings from Postgres', () => {
    it.each([
      ['12300000', '$12.3M'],
      ['450000.00', '$450K'],
      ['0.00', '$0'],
      ['1920000000', '$1.92B'],
    ])('formats the string %p as %p', (input, expected) => {
      expect(formatCurrency(input)).toBe(expected);
    });

    it('still rejects a string that is not a number', () => {
      expect(formatCurrency('not a figure')).toBe(NO_FIGURE);
      expect(formatCurrency('')).toBe(NO_FIGURE);
      expect(formatCurrency('   ')).toBe(NO_FIGURE);
    });
  });

  describe('describeCurrency', () => {
    it('speaks the figure when there is one', () => {
      expect(describeCurrency(12_300_000)).toBe('$12.3M');
      expect(describeCurrency(0)).toBe('$0');
    });

    it('replaces the unspeakable dash with words', () => {
      expect(describeCurrency(null)).toBe('no box office yet');
      expect(describeCurrency(null)).not.toContain(NO_FIGURE);
    });
  });
});
