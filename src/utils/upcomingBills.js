export function kolkataToday() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const pick = type => parts.find(part => part.type === type).value;
  return [pick('year'), pick('month'), pick('day')].join('-');
}

export function billsForMonth(bills, ym, property) {
  const [year, month] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return bills.flatMap(bill => {
    if (property && (bill.is_shared || bill.property_id !== property)) return [];
    const day = Math.min(last, Number(bill.first_due.slice(8, 10)));
    const due = bill.monthly ? `${ym}-${String(day).padStart(2, '0')}` : bill.first_due;
    if (!due.startsWith(ym) || due < bill.first_due || (bill.end_before && due >= bill.end_before)) return [];
    return [{ ...bill, due, payment: bill.upcoming_bill_payments?.find(p => p.due_on === due) }];
  }).sort((a, b) => a.due.localeCompare(b.due) || a.label.localeCompare(b.label));
}

export function unpaidTotal(bills) {
  return bills.reduce((paise, b) => paise + (b.payment ? 0 : Math.round(Number(b.amount) * 100)), 0) / 100;
}
