export const uuid = value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value ?? '');
export const sourceTabs = ['Tenants & Occupancy','Rent Payments','Other Income & Expenses','Deposits','Monthly Summary','Sync Status'];
export const documentLink = id => 'https://nivaops.vercel.app/?tenant-id=' + id;

export function verifyReaders(permissions, people, serviceAccount) {
  const configured = people.map(s => s.toLowerCase());
  if (configured.length !== 2 || new Set([...configured, serviceAccount.toLowerCase()]).size !== 3) return false;
  const approved = new Set([...configured, serviceAccount.toLowerCase()]);
  return permissions.length === approved.size && permissions.every(p => p.type === 'user'
    && p.emailAddress && (!('expirationTime' in p) || !p.expirationTime)
    && (p.emailAddress.toLowerCase() !== serviceAccount.toLowerCase() || p.role === 'writer')
    && approved.delete(p.emailAddress.toLowerCase())) && !approved.size;
}

const number = value => Number(value ?? 0);
const localDate = (date, fmt) => date ? new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric', ...fmt
}).format(new Date(date)) : '';
const localMonth = date => date ? localDate(date).split('/').reverse().slice(0,2).join('-') : '';
const cash = value => Math.round((value + Number.EPSILON) * 100) / 100;
export function snapshot({ properties, occupancies, payments, income, expenses, now }) {
  const prop = new Map(properties.map(p => [p.id,p.name]));
  const label = row => row.property_id === null ? 'Shared' : prop.get(row.property_id);
  const agg = new Map();
  const totals = month => {
    if (!/^\d{4}-\d{2}$/.test(month ?? '')) throw Error('Invalid source date');
    if (!agg.has(month)) agg.set(month,[0,0,0]);
    return agg.get(month);
  };
  if ([...occupancies,...payments,...income,...expenses].some(r => !label(r))) throw Error('Unexpected property');
  const ids = occupancies.map(o => {
    const t = o.tenant;
    if (!t || !uuid(t.id)) throw Error('Invalid tenant reference');
    const onFile = Boolean(t.id_photo_url);
    return [o.id,t.id,label(o),t.name,t.phone,o.room?.room_number ?? '',o.bed?.bed_number ?? '',o.start_date,
      o.end_date ?? '',number(o.monthly_rent),o.status,onFile ? 'Yes' : 'No',onFile ? documentLink(t.id) : ''];
  });
  const rent = payments.map(p => {
    const received = p.status === 'paid' ? number(p.amount_collected ?? p.amount) : 0;
    if (received && p.paid_at) totals(localMonth(p.paid_at))[0] += received;
    return [p.id,label(p),p.month,number(p.amount),received,localDate(p.paid_at),p.status];
  });
  const entries = [
    ...income.map(r => { totals(r.date.slice(0,7))[1] += number(r.amount);
      return [r.id,label(r),r.date,'Income',r.category ?? r.type,number(r.amount)]; }),
    ...expenses.map(r => { const a = totals(r.expense_date.slice(0,7));
      if (r.category !== 'deposit_refund') a[2] += number(r.amount);
      return [r.id,label(r),r.expense_date,'Expense',r.category,number(r.amount)]; }),
  ].sort((a,b) => b[2].localeCompare(a[2]) || a[0].localeCompare(b[0]));
  return [
    [['Occupancy ID','Tenant ID','Property','Tenant','Phone','Room','Bed','Move-in','Move-out','Monthly rent','Status','ID on file','Open ID in NivaOps'], ...ids],
    [['Payment ID','Property','Rent month','Amount due','Amount collected','Paid date (IST)','Status'], ...rent],
    [['ID','Property','Date','Type','Category','Amount'], ...entries],
    [['Occupancy ID','Property','Deposit','Status','Settled at'], ...occupancies.filter(o => number(o.deposit_amount) > 0)
      .map(o => [o.id,label(o),number(o.deposit_amount),o.deposit_status,localDate(o.deposit_settled_at)])],
    [['Month','Rent received','Other income','Operating expenses','Recorded operating result'],
      ...[...agg].sort((a,b) => b[0].localeCompare(a[0])).map(([k,[r,i,e]]) => [k,cash(r),cash(i),cash(e),cash(r+i-e)])],
    [['Status','Verified'],['Last successful sync (IST)',localDate(now,{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true})],['Trigger','NivaOps Settings']],
  ];
}

export function sheetWrites(metadata, pages) {
  const output = [];
  if (pages.length !== sourceTabs.length) throw Error('Missing mirror data');
  sourceTabs.forEach((name, i) => {
    const matches = metadata.filter(s => s.title === name);
    const m = matches[0];
    const rows = pages[i];
    const width = Math.max(...rows.map(r => r.length));
    if (matches.length !== 1 || m.gridProperties.columnCount < width) throw Error('Unexpected mirror layout');
    const rowCount = Math.max(m.gridProperties.rowCount,rows.length);
    if (rowCount > m.gridProperties.rowCount) output.push({appendDimension:{sheetId:m.sheetId,dimension:'ROWS',length:rowCount-m.gridProperties.rowCount}});
    // updateCells with a range clears stale values in the remainder, without changing formatting.
    output.push({updateCells:{range:{sheetId:m.sheetId,startRowIndex:0,endRowIndex:rowCount,startColumnIndex:0,endColumnIndex:width},
      rows:rows.map(values => ({values:values.map(v => ({userEnteredValue:typeof v === 'number' ? {numberValue:v} : {stringValue:String(v ?? '')}}))})),
      fields:'userEnteredValue'}});
  });
  return output;
}
