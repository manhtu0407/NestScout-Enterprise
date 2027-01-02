import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDate, displayDay, monthDays, shiftMonth, vietnamToday } from './calendar.ts';

test('Vietnamese date inputs keep ISO filters and reject rollover dates', () => {
  assert.equal(calendarDate(''), '');
  assert.equal(calendarDate('2/1/2027'), '2027-01-02');
  assert.equal(calendarDate('29022024'), '2024-02-29');
  assert.equal(calendarDate('2027-01-02'), '2027-01-02');
  assert.equal(calendarDate(displayDay('2024-03-12')), '2024-03-12');
  for (const value of ['29/02/2027', '31/04/2026', '31/12/1999', '1/13/2026', '29']) assert.equal(calendarDate(value), null);
  assert.equal(vietnamToday(Date.parse('2026-12-31T17:00Z')), '2027-01-01');
});

test('calendar weeks start on Monday and navigation respects the supported year range', () => {
  assert.equal(monthDays('2027-01-15')[4], '2027-01-01');
  assert.equal(monthDays('2024-02-01').filter(Boolean).length, 29);
  assert.equal(shiftMonth('2024-01-31', 1), '2024-02-29');
  assert.equal(shiftMonth('2026-12-31', 1), '2027-01-31');
  assert.equal(shiftMonth('2000-01-01', -1), '2000-01-01');
  assert.equal(shiftMonth('9999-12-31', 1), '9999-12-31');
});
