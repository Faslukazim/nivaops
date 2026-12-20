export function kolkataToday() {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const pick = type => parts.find(part => part.type === type).value;
  return [pick('year'), pick('month'), pick('day')].join('-');
}

const compareBillDates = (a, b) => a.due.localeCompare(b.due) || a.label.localeCompare(b.label);

export function billsForMonth(bills, ym, property) {
  const [year, month] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return bills.flatMap(bill => {
    if (property && (bill.is_shared || bill.property_id !== property)) return [];
    const day = Math.min(last, Number(bill.first_due.slice(8, 10)));
    const due = bill.monthly ? `${ym}-${String(day).padStart(2, '0')}` : bill.first_due;
    if (!due.startsWith(ym) || due < bill.first_due || (bill.end_before && due >= bill.end_before)) return [];
    const payments=(bill.upcoming_bill_payments||[]).filter(p=>p.due_on===due);
    const paid=payments.reduce((n,p)=>n+Math.round(Number(p.amount)*100),0);
    const remaining=Math.max(0,Math.round(Number(bill.amount)*100)-paid)/100;
    const latest=payments.map(p=>p.paid_on).sort().at(-1);
    return [{...bill,due,remaining,paid:paid/100,payment:remaining?null:{amount:paid/100,paid_on:latest}}];
  }).sort(compareBillDates);
}

export function unpaidTotal(bills) {
  return bills.reduce((paise, b) => paise + (b.payment ? 0 : Math.round(Number(b.remaining??b.amount) * 100)), 0) / 100;
}

// Home includes overdue bills from the current month and future bills up to
// seven calendar days away. "today" is already the workspace's IST date.
export function billAttentionWindow(today) {
  const near = new Date(today + 'T00:00:00Z');
  near.setUTCDate(near.getUTCDate() + 7);
  const through = near.toISOString().slice(0, 10);
  const firstMonth = today.slice(0, 7);
  const lastMonth = through.slice(0, 7);
  const end = new Date(Date.UTC(near.getUTCFullYear(), near.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return { start: firstMonth + '-01', end, through, months: firstMonth === lastMonth ? [firstMonth] : [firstMonth, lastMonth] };
}

export function attentionBills(bills, window) {
  return window.months.flatMap(ym => billsForMonth(bills, ym))
    .filter(bill => !bill.payment && bill.due <= window.through);
}

export function earlierUnpaid(bills,month,propertyFilter) {
  return bills.flatMap(b=>{
    const rows=[];
    let cursor=b.first_due.slice(0,7);
    while(cursor<month && (!b.end_before||cursor<=b.end_before.slice(0,7))){
      rows.push(...billsForMonth([b],cursor,propertyFilter).filter(row=>!row.payment));
      if(!b.monthly) break;
      const [year,m]=cursor.split('-').map(Number);
      cursor=new Date(Date.UTC(year,m,1)).toISOString().slice(0,7);
    }
    return rows;
  }).sort(compareBillDates);
}
