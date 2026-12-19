export function matchesResident(t, raw) {
  const q=raw.trim().toLowerCase();
  const digits=q.replace(/\D/g,'');
  if (digits.length>=4 && /^[+()\d\s-]+$/.test(q))
    return String(t.phone || '').replace(/\D/g,'').includes(digits);
  const room=String(t.roomNumber).toLowerCase();
  const text=[t.name,t.propertyName].join(' ').toLowerCase();
  return q.replace(/\b(room|bed)\s*#?\s*([a-z]?\d+)\b/g,'$1:$2')
    .split(/\s+/).every(word=>{
      if (word.startsWith('bed:')) return word.slice(4)===String(t.bedNumber);
      if (word.startsWith('room:')) return word.slice(5)===room;
      return /^[a-z]?\d+$/.test(word) ? room===word : text.includes(word);
    });
}

export function restoreBlock(t) {
  if (t.linked) return 'A later stay is linked to this visit.';
  if (t.depositSettledAt || ['adjusted','returned','forfeited'].includes(t.depositStatus)
    || t.checkout?.previous_bills?.length || Number(t.checkout?.days) || Number(t.checkout?.credit))
    return 'Review the financial settlement before reopening.';
  if (t.bedStatus!=='available') return 'The original bed is unavailable.';
  return '';
}

export function nextRenewal(t,today) {
  const day=Number(t.rentDueDay);
  if (!day || !t.joinDate) return '';
  const [y,m]=today.split('-').map(Number);
  for (let offset=0;offset<3;offset++) {
    const d=new Date(Date.UTC(y,m+offset,0));
    d.setUTCDate(Math.min(day,d.getUTCDate()));
    const iso=d.toISOString().slice(0,10);
    if (iso>=today && iso>t.joinDate) return iso;
  }
  return '';
}

export function received(p) {
  return Number(p.partial_total || 0)+(p.status==='paid'?Number(p.amount_collected??p.amount):0);
}

export function incoming(bookings,t) {
  return bookings.find(b=>b.bed_id && b.bed_id===t.bedId && b.status==='pending');
}
