import { extensionQuote } from './extension.js';

export function rentRecordDueDate(month, day) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(Math.min(Math.max(1, Number(day) || 1), new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
}

export function compareRentDueDates(a, b, month) {
  return rentRecordDueDate(month, a.dueDay).localeCompare(rentRecordDueDate(month, b.dueDay))
    || (a.name ?? '').localeCompare(b.name ?? '', 'en-IN')
    || (a.id ?? '').localeCompare(b.id ?? '');
}

// A notice is not a receipt. Only replace the display for the renewal
// belonging to this stay; do not change the bill or an earlier debt.
export function noticeRenewal(record, tenant, month) {
  const end = tenant?.noticeEndDate;
  if (!end || record.status === 'paid' || record.isMoveInMonth ||
      (record.occupancyId && tenant.occupancyId && record.occupancyId !== tenant.occupancyId)) return null;
  const due = rentRecordDueDate(month, record.dueDay);
  const start = tenant.extensionFrom;
  if (start && start < end && start.slice(0, 7) === month) {
    const quote = extensionQuote(tenant.monthlyRent, start, end, tenant.extensionNoFood, 0, tenant.extensionDailyRate ?? null);
    if (!quote.valid || start !== due || (tenant.joinDate && start <= tenant.joinDate) ||
        Number(record.partialTotal) > 0 || record.installments?.length || record.paidAt || record.amountCollected != null) {
      return { kind: 'review' };
    }
    return { kind: 'extension', quote };
  }
  return end <= due ? { kind: 'hold' } : null;
}
