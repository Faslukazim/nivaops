import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentDraft, extensionMessageContext,tenantPaymentOptions} from '../src/utils/paymentMessage.js';
const tenant={occupancyId:'same',name:'Test',monthlyRent:7500,joinDate:'2025-08-20',extensionFrom:'2026-12-20',noticeEndDate:'2026-12-23',extensionDailyRate:450};
const record={occupancy_id:'same',month:'2026-12',due_day:20,status:'unpaid',amount:7500,amount_collected:null,partial_total:0};
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
test('extension draft uses saved charge and GPay, not full rent',()=>{
 const [option]=tenantPaymentOptions([record],tenant,'2026-12-22');
 assert.equal(option.rent,1350);
 const text=paymentDraft({name:'Test',roomNumber:'S4',organizationId:org,...option});
 for(const word of ['Additional stay charge: ₹1,350','20 December 2026','23 December 2026','3 nights','3 × ₹450','9037734074','by 20 December 2026'])assert.ok(text.includes(word),text);
 assert.ok(!text.includes('7,500'));assert.ok(!text.includes('refund'));
});
test('do not draft paid, held, other stay, future, or reviewed extension',()=>{
 for(const p of [{...record,status:'paid'},{...record,partial_total:100},{...record,installments:[{amount:100}]},{...record,occupancy_id:'other'},{...record,due_day:19},{...record,month:'2027-01'}])assert.deepEqual(tenantPaymentOptions([p],tenant,'2026-12-22'),[]);
 assert.deepEqual(tenantPaymentOptions([record],{...tenant,extensionFrom:null,noticeEndDate:'2026-12-20'},'2026-12-22'),[]);
 assert.equal(extensionMessageContext({kind:'review'},tenant),null);
});
test('normal and partial reminders use remaining amount and preserve payment details',()=>{
 const ordinary={...tenant,noticeEndDate:null,extensionFrom:null};
 const [p]=tenantPaymentOptions([{...record,amount:2500,partial_total:5000}],ordinary,'2026-12-22');
 const msg=paymentDraft({name:'Test',organizationId:org,...p});
 assert.ok(msg.includes('Rent balance due: ₹2,500'));
 assert.ok(msg.includes('Earlier payments: ₹5,000'));
 assert.equal(paymentDraft({rent:0}),null);
 assert.ok(!paymentDraft({name:'Test',rent:2500,organizationId:'other',upiId:'test@upi'}).includes('9037734074'));
});

test('cross-year extension draft uses agreed held-deposit quote and original December renewal',()=>{
 const stay={...tenant,extensionFrom:'2026-12-25',noticeEndDate:'2027-01-12',extensionDailyRate:null,
   depositStatus:'held',depositAmount:500,noticeDepositAction:'adjusted'};
 const bill={...record,due_day:25};
 const [option]=tenantPaymentOptions([bill],stay,'2026-12-24');
 assert.equal(option.rent,4000);
 const text=paymentDraft({name:'Test',roomNumber:'F5',organizationId:org,...option});
 for(const phrase of ['Additional stay charge: ₹4,500','Refundable deposit adjustment: −₹500','Net amount payable: ₹4,000','by 25 December 2026','12 January 2027','18 nights']) assert.ok(text.includes(phrase),text);
 assert.ok(!text.includes('before checkout'));
 assert.deepEqual(tenantPaymentOptions([bill],{...stay,depositStatus:'returned'},'2026-12-24'),[]);
 assert.deepEqual(tenantPaymentOptions([bill],{...stay,depositStatus:'adjusted'},'2026-12-24'),[]);
 assert.deepEqual(tenantPaymentOptions([{...bill,partial_total:100}],stay,'2026-12-24'),[]);
 assert.equal(tenantPaymentOptions([bill],{...stay,noticeDepositAction:'later'},'2026-12-24')[0].rent,4500);
});
