import { noticeRenewal, rentRecordDueDate } from './noticeRenewal.js';
import { payee, number, dateLabel } from './staybMessage.js';

const STAYB = 'd58a3cb8-9b68-4947-b743-0da9f0e27a41';
const fmt = n => new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(n));
export function paymentDraft({name, roomNumber, bedNumber, rent, upiId, advance, billMonth, organizationId, extension, partialTotal}) {
  if (!Number.isFinite(Number(rent)) || Number(rent)<=0) return null;
  const pending = extension ? 'Additional stay charge' : Number(partialTotal)>0 ? 'Rent balance due' : 'Rent Due';
  const credit = Number(extension?.credit || 0);
  const grossCharge = Number(rent) + credit;
  const details = extension ? [
    `${dateLabel(extension.start)} – ${dateLabel(extension.end)} · ${extension.days} ${extension.days===1?'night':'nights'}`,
    ...(extension.dailyRate!=null ? [`${extension.days} × ${fmt(extension.dailyRate)}`] : []),
    ...(credit > 0 ? [`Refundable deposit adjustment: −${fmt(credit)}`, `Net amount payable: ${fmt(rent)}`] : []),
    `Please complete the payment by ${dateLabel(extension.start)}.`,
  ] : Number(partialTotal)>0 ? [`Earlier payments: ${fmt(partialTotal)}`] : [];
  if (organizationId===STAYB) return [
    `Hi ${name},`, `*${pending}: ${fmt(grossCharge)}*`,
    ...(String(roomNumber??'').trim() ? [`Room: ${String(roomNumber).trim()}`] : []),
    ...details, 'Please pay via GPay to the following number.', `*${payee}*`, number,
    'Please share the payment screenshot after completing the transaction.',
  ].join('\n\n');
  if (extension) return [
    `Hi ${name},`, `*${pending}: ${fmt(grossCharge)}*`,
    ...details, ...(upiId ? [`Pay via GPay/UPI: ${upiId}`] : []),
    'Please share the payment screenshot after completing the transaction.',
  ].join('\n\n');
  return `Hi ${name}, rent reminder for Room ${roomNumber} Bed ${bedNumber}${billMonth?` (${billMonth})`:''}. Amount due ${fmt(rent)}${Number(advance)>0?` (${fmt(advance)} advance credited)`:''} is unpaid. Please pay at your earliest.${upiId?` Pay via GPay/UPI: ${upiId}`:''}`;
}
export function extensionMessageContext(notice, tenant) {
  if (notice?.kind!=='extension' || !notice.quote?.valid || !(notice.quote.due>0)) return null;
  return {start:tenant.extensionFrom,end:tenant.noticeEndDate,days:notice.quote.days,dailyRate:tenant.extensionDailyRate ?? null,
    ...(notice.quote.credit>0 ? {credit:notice.quote.credit} : {})};
}
// History can include previous visits, so never use another stay's bill.
export function tenantPaymentOptions(history, tenant, today) {
  if (!Array.isArray(history) || !tenant.occupancyId) return [];
  return history.flatMap(p => {
    if(p.extensionProjection || p.ordinaryActionAllowed===false) return []; // dedicated verified extension draft pending
    if (p.occupancy_id!==tenant.occupancyId || p.status!=='unpaid' || !(Number(p.amount)>0) || p.month>today.slice(0,7)) return [];
    const record={occupancyId:p.occupancy_id,status:p.status,dueDay:p.due_day,partialTotal:p.partial_total,
      installments:p.installments,paidAt:p.paid_at,amountCollected:p.amount_collected,
      isMoveInMonth:tenant.joinDate?.slice(0,7)===p.month};
    const notice=noticeRenewal(record,tenant,p.month);
    const extension=extensionMessageContext(notice,tenant);
    if (extension) return [{month:p.month,rent:notice.quote.due,extension}];
    if (notice || rentRecordDueDate(p.month,p.due_day)>today) return [];
    return [{month:p.month,rent:Number(p.amount),partialTotal:p.partial_total}];
  });
}
