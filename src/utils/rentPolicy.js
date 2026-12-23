import { dateInIndia } from './receiptDate.js';

export const OPENING_MONTH = '2026-12';

export function canGenerateRent(month, today = dateInIndia()) {
  return month >= OPENING_MONTH && month === today.slice(0, 7);
}

export function validateCollection(due, received, reason) {
  const total = Math.round(Number(due) * 100);
  const paid = Math.round(Number(received) * 100);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(paid) || paid <= 0 || paid > total)
    throw new Error('Check the rent and amount received.');
  if (paid < total && !reason?.trim())
    throw new Error('Choose a deduction reason before closing this bill.');
}

// StayB's deployed server worker is the only generation path from the new cycle onward.
// A rejected or unrecognised response must not fall back to speculative client billing.
export async function tryStayBMonthlyRent(propertyId, yearMonth, invoke) {
  if (!propertyId || yearMonth < '2027-01') return null;
  const { data, error } = await invoke('ensure_stayb_monthly_rent', { p_property: propertyId });
  if (error) throw error;
  if (data?.handled === false) return null;
  if (data?.handled !== true || !Number.isInteger(data.created) || !Number.isInteger(data.needs_review)) {
    throw new Error('Could not verify monthly rent generation. Please retry.');
  }
  return data;
}

// Historical balances for former/changed stays are deliberately review-only.
export function priorRentReviewReason(record, activeTenant, noticeRenewal) {
  if (record.occupancyStatus === 'ended' || (record.tenantStatus && record.tenantStatus !== 'active')) return 'Ended stay · verify checkout settlement';
  if (record.occupancyStatus !== 'active' || record.tenantStatus !== 'active' || !activeTenant || (record.occupancyId && activeTenant.occupancyId && record.occupancyId !== activeTenant.occupancyId) || noticeRenewal) return 'Stay or notice needs review';
  return null;
}

export function isCurrentRentBill(record, fallbackMonth, currentMonth) {
  return (record.billMonth ?? fallbackMonth) === currentMonth;
}
