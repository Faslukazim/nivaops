import assert from 'node:assert/strict';
import test from 'node:test';
import { noticeRenewal, rentRecordDueDate } from '../src/utils/noticeRenewal.js';

const stay = {occupancyId:'sample', monthlyRent:7500, joinDate:'2026-11-20', extensionFrom:'2026-12-20',
  noticeEndDate:'2026-12-23', extensionDailyRate:450, extensionNoFood:false};
const bill = {occupancyId:'sample', dueDay:20, status:'unpaid', amount:7500};

test('saved extension takes over the display for its renewal, not older bills', () => {
  assert.deepEqual(noticeRenewal(bill, stay, '2026-12'), {kind:'extension', quote:{days:3,gross:1350,food:0,due:1350,valid:true}});
  assert.equal(noticeRenewal(bill, {...stay,extensionDailyRate:350,extensionNoFood:true}, '2026-12').quote.due,1050);
  assert.equal(noticeRenewal(bill, {...stay,extensionDailyRate:null}, '2026-12').quote.due,750);
  assert.equal(noticeRenewal(bill, stay, '2026-11'),null);
  assert.equal(noticeRenewal({...bill,occupancyId:'earlier'}, stay, '2026-12'),null);
  assert.equal(noticeRenewal({...bill,isMoveInMonth:true}, stay, '2026-12'),null);
});
test('paid and partially paid bills are not replaced with a quote', () => {
  assert.equal(noticeRenewal({...bill,status:'paid',paidAt:'2026-12-20'}, stay, '2026-12'),null);
  for (const record of [{...bill,partialTotal:500}, {...bill,installments:[{amount:500}]},
    {...bill,dueDay:19}, {...bill,amountCollected:500}]) {
    assert.deepEqual(noticeRenewal(record, stay, '2026-12'),{kind:'review'});
  }
});
test('old notice behavior remains; no estimated extension without a notice', () => {
  assert.deepEqual(noticeRenewal(bill, {...stay,noticeEndDate:'2026-12-20',extensionFrom:null}, '2026-12'), {kind:'hold'});
  assert.equal(noticeRenewal(bill, {...stay,noticeEndDate:null}, '2026-12'),null);
  assert.equal(rentRecordDueDate('2027-02',31),'2027-02-28');
});
