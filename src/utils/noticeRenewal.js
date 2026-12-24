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
    // Notice adjustment is a payment-request preference, never a deposit settlement.
    const wantsCredit = tenant.noticeDepositAction === 'adjusted';
    const deposit = Number(tenant.depositAmount);
    if (wantsCredit && (tenant.depositStatus !== 'held' || !Number.isFinite(deposit) || deposit <= 0))
      return { kind: 'review' };
    const credit = wantsCredit ? deposit : 0;
    const quote = extensionQuote(tenant.monthlyRent, start, end, tenant.extensionNoFood, credit, tenant.extensionDailyRate ?? null);
    if (!quote.valid || start !== due || (tenant.joinDate && start <= tenant.joinDate) ||
        Number(record.partialTotal) > 0 || record.installments?.length || record.paidAt || record.amountCollected != null) {
      return { kind: 'review' };
    }
    return { kind: 'extension', quote: credit > 0 ? {...quote, credit} : quote };
  }
  return end <= due ? { kind: 'hold' } : null;
}
