import assert from 'node:assert/strict'
import { buildDraft, whatsapp, payee, number } from '../src/utils/staybMessage.js'

const direct = {name:'Sample', building:'StayB', arrival:'2026-12-21', due:8500, paid:0, remaining:0, admission:true}
const terms = {rent:7500, fee:500, deposit:500}
const draft = buildDraft(direct, terms)
assert.match(draft, /Move-in payment due: \*₹8,500\*\nFirst month’s rent: ₹7,500\nAdmission fee: ₹500\nRefundable deposit: ₹500/)
assert.equal(decodeURIComponent(whatsapp('+919000000000',draft).split('?text=')[1]), draft)
assert.match(buildDraft({...direct,due:5500,paid:3000},terms), /Move-in balance due: \*₹5,500\*[\s\S]*Already received: ₹3,000/)
assert.doesNotMatch(buildDraft({...direct,due:8000},terms), /First month’s rent|Admission fee|Refundable deposit/)
assert.doesNotMatch(buildDraft({...direct,due:7500},{rent:7500,fee:0,deposit:0}), /Admission fee|Refundable deposit/)
assert.match(buildDraft({...direct,admission:false,due:4500,remaining:4000},terms), /Booking advance due \*₹4,500\*[\s\S]*₹4,000 will be due at check-in/)
assert.match(buildDraft({...direct,admission:false,sameDay:true},terms), /Move-in balance \*₹8,500\*/)
assert.match(buildDraft({...direct,due:0,paid:8500},terms), /Your admission is confirmed/)
console.log('PASS direct, partial, unmatched, no-fee, booking, paid, and WhatsApp draft cases')

for (const building of ['StayB', 'StayB Elite']) {
  for (const admission of [true, false]) {
    const message = buildDraft({...direct, building, admission, pass:'legacy-token', upi:'old@bank'}, terms)
    assert.ok(message.includes('Pay via GPay to '+payee+'\n'+number))
    assert.doesNotMatch(message, /QR|UPI ID|old@bank|legacy-token/)
  }
}
assert.doesNotMatch(buildDraft({...direct,due:0,paid:8500},terms), /Pay via GPay/)
console.log('PASS both properties use GPay only, including legacy QR data')
