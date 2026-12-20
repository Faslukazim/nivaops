import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareRentDueDates } from '../src/utils/noticeRenewal.js';
import { billsForMonth, earlierUnpaid } from '../src/utils/upcomingBills.js';

test('rent records from both properties sort by the displayed date', () => {
  const rows = [
    { id: 'elite-28', dueDay: 28, name: 'Resident C' },
    { id: 'stayb-4', dueDay: 4, name: 'Resident B' },
    { id: 'elite-8', dueDay: 8, name: 'Resident D' },
    { id: 'elite-4', dueDay: 4, name: 'Resident A' },
  ];
  assert.deepEqual(rows.sort((a, b) => compareRentDueDates(a, b, '2027-01')).map(r => r.id),
    ['elite-4', 'stayb-4', 'elite-8', 'elite-28']);
  assert.equal(compareRentDueDates({ dueDay: 31 }, { dueDay: 28 }, '2027-02'), 0);
});

test('overdue bill occurrences stay in chronological order across schedules and months', () => {
  const bills = [
    { id: 'rent', label: 'Rent', property_id: 'stayb', amount: 100, monthly: true, first_due: '2026-11-15',
      upcoming_bill_payments: [{ due_on: '2026-11-15', paid_on: '2026-11-15', amount: 100 }] },
    { id: 'salary', label: 'Salary', property_id: 'elite', amount: 100, monthly: true, first_due: '2026-11-05' },
    { id: 'internet', label: 'Internet', property_id: 'stayb', amount: 100, first_due: '2026-11-28' },
  ];
  assert.deepEqual(earlierUnpaid(bills, '2027-01').map(b => b.due),
    ['2026-11-05', '2026-11-28', '2026-12-05', '2026-12-15']);
  assert.deepEqual(earlierUnpaid(bills, '2027-01', 'stayb').map(b => b.due),
    ['2026-11-28', '2026-12-15']);
  assert.deepEqual(billsForMonth(bills, '2027-01').map(b => b.due), ['2027-01-05', '2027-01-15']);
});
