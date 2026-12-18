import assert from 'node:assert/strict';
import { receiptTimestamp, dateInIndia } from '../src/utils/receiptDate.js';
import { computeTenantStatus, STATUS } from '../src/utils/paymentStatus.js';
const current=dateInIndia().slice(0,7);
const early={paymentStatus:'Paid',paymentDate:'2020-01-01',paidBillMonth:current};
assert.equal(computeTenantStatus(early),STATUS.PAID);
assert.notEqual(computeTenantStatus({...early,paidBillMonth:'2020-01'}),STATUS.PAID);
assert.equal(computeTenantStatus({paymentStatus:'Paid',paymentDate:dateInIndia()}),STATUS.PAID);

const now = new Date('2026-12-06T19:30:00Z'); // 7 December, 1 am IST
assert.equal(dateInIndia(now), '2026-12-07');
assert.equal(receiptTimestamp('2026-12-07', now), now.toISOString());
assert.equal(receiptTimestamp('2026-12-06', now), '2026-12-05T18:30:00.000Z');
const november = receiptTimestamp('2026-11-30', now);
const december = receiptTimestamp('2026-12-01', now);
// Finance uses midnight in India as the P&L receipt boundary.
const decemberBoundary = new Date(Date.UTC(2026, 11, 1, 0, -330)).toISOString();
assert(november < decemberBoundary);
assert.equal(december, decemberBoundary);
assert.throws(() => receiptTimestamp('2026-12-08', now));
assert.throws(() => receiptTimestamp('2026-11-31', now));
assert.throws(() => receiptTimestamp('', now));
console.log('Receipt dates: IST today, prior day, month-end and invalid dates passed.');
