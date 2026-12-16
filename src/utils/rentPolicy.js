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
