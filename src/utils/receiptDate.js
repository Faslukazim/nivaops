const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function dateInIndia(now = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function receiptTimestamp(date, now = new Date()) {
  const today = dateInIndia(now);
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2000-01-01' || date > today) {
    throw new Error('Choose a receipt date no later than today.');
  }
  const timestamp = new Date(`${date}T00:00:00+05:30`);
  if (!Number.isFinite(timestamp.getTime()) || dateInIndia(timestamp) !== date) {
    throw new Error('Enter a valid receipt date.');
  }
  return date === today ? now.toISOString() : timestamp.toISOString();
}
