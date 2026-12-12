import assert from 'node:assert/strict';
import { attentionBills, billAttentionWindow, unpaidTotal } from '../src/utils/upcomingBills.js';

const makeBill = (id, first_due, amount, monthly = true, payments = []) => ({
  id, label: id, first_due, amount, monthly, upcoming_bill_payments: payments.map(due_on => ({ due_on })),
});
const records = [
  makeBill('a', '2027-01-04', 50000),
  makeBill('b', '2027-01-05', 100000),
  makeBill('c', '2026-12-03', 28000, true, ['2027-01-03']),
  makeBill('d', '2027-01-06', 44000),
  makeBill('e', '2026-11-20', 5000, false),
  {...makeBill('f', '2026-11-04', 2500), end_before:'2027-01-01'},
  {...makeBill('shared', '2027-01-02', 2000), is_shared:true},
  makeBill('prepaid', '2026-12-04', 20000, true, ['2026-12-04']),
];
const snapshot = date => attentionBills(records, billAttentionWindow(date));
const datesFor = (date, id) => snapshot(date).filter(r => r.id === id).map(r => r.due);
assert.deepEqual(billAttentionWindow('2026-12-28'), {
  start:'2026-12-01', end:'2027-02-01', through:'2027-01-04', months:['2026-12','2027-01'],
});
assert.deepEqual(datesFor('2026-12-28','a'), ['2027-01-04']);
assert.deepEqual(datesFor('2026-12-28','b'), []);
assert.deepEqual(datesFor('2026-12-29','b'), ['2027-01-05']);
assert.deepEqual(datesFor('2026-12-29','c'), ['2026-12-03']);
assert.deepEqual(datesFor('2026-12-29','d'), []);
assert.deepEqual(datesFor('2026-12-29','e'), []);
assert.deepEqual(datesFor('2026-12-29','f'), ['2026-12-04']);
assert.deepEqual(datesFor('2026-12-29','shared'), ['2027-01-02']);
assert.deepEqual(datesFor('2026-12-29','prepaid'), ['2027-01-04']);
assert.equal(unpaidTotal(snapshot('2026-12-29')), 202500);
assert.deepEqual(billAttentionWindow('2028-02-24').months, ['2028-02','2028-03']);
assert.deepEqual(billAttentionWindow('2028-02-21').months, ['2028-02']);
console.log('Home bill preview: December–January cutoff, overdue, prepaid occurrence, shared bills and leap month passed.');
