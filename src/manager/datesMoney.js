const businessDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const rupees = new Intl.NumberFormat('en-IN', { currency: 'INR', style: 'currency', maximumFractionDigits: 2, minimumFractionDigits: 0 });

export function todayInIndia(now = new Date()) {
  const parts = Object.fromEntries(businessDate.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addDays(date, count) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + count);
  return day.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  const midnight = date => Date.parse(`${date}T00:00:00Z`);
  return (midnight(to) - midnight(from)) / 86400000;
}

export function nextAnchor(date, day) {
  const [year, month] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(last, day))).toISOString().slice(0, 10);
}

export function displayDay(date) {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

export function money(paise) {
  return rupees.format(Number(paise) / 100);
}

export function paise(input) {
  const value = String(input ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter a valid rupee amount with up to two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const total = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(total)) throw new Error('Amount is too large.');
  return total;
}

export function rentState(bill, today) {
  if (Number(bill.outstanding_paise) === 0) return 'Paid';
  const difference = daysBetween(today, bill.due_on);
  if (difference < 0) return 'Overdue';
  if (difference === 0) return 'Due today';
  if (difference <= 2) return 'Due soon';
  return 'Upcoming';
}
