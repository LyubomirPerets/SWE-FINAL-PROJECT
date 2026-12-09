import { expect, test } from '@playwright/test';
import { getFirstName, getGreeting } from '../src/lib/greeting';

// Pure functions: these run in Node and never open a page.
const at = (hour: number, minute: number) => new Date(2026, 0, 15, hour, minute);

test.describe('getGreeting', () => {
  for (const [hour, minute, expected] of [
    [3, 59, 'Good evening'],
    [4, 0, 'Good morning'],
    [11, 59, 'Good morning'],
    [12, 0, 'Good afternoon'],
    [16, 59, 'Good afternoon'],
    [17, 0, 'Good evening'],
  ] as const) {
    test(`${hour}:${String(minute).padStart(2, '0')} is "${expected}"`, () => {
      expect(getGreeting(at(hour, minute))).toBe(expected);
    });
  }
});

test.describe('getFirstName', () => {
  test('takes the first word of a full name', () => {
    expect(getFirstName('James Reid')).toBe('James');
  });
  test('trims surrounding whitespace', () => {
    expect(getFirstName('  James  ')).toBe('James');
  });
  test('returns an empty string for an empty name', () => {
    expect(getFirstName('')).toBe('');
    expect(getFirstName('   ')).toBe('');
  });
  test('returns an empty string for null or undefined', () => {
    expect(getFirstName(null)).toBe('');
    expect(getFirstName(undefined)).toBe('');
  });
});
