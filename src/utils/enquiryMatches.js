const STAYB_ENQUIRY_PROPERTIES = new Set([
  'ab8a2c26-c6fd-436d-8c10-6fa3a826743c',
  'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4',
]);

export const supportsStayBEnquiries = propertyId => STAYB_ENQUIRY_PROPERTIES.has(propertyId);
const exactKinds = new Set(['free','notice','short','relocate']);
export const isFallbackMatch = row => ['alternative','staged','partial','nonac_alternative'].includes(row.match_kind);
export const isVacancyMatch = row => exactKinds.has(row.match_kind) || isFallbackMatch(row) || Boolean(row.nonac_alternative);
const bedCount = n => n+' '+(n===1?'bed':'beds');

export const isFollowUpDue = (row,today) => Boolean(row.follow_on && row.follow_on<=today);

// Supabase returns ISO calendar dates; keep overdue join dates visible and
// put undated legacy rows last. Stable ties retain the original server order.
const joiningDate = row => /^\d{4}-\d{2}-\d{2}$/.test(row.target_date||'') ? row.target_date : '9999-99-99';
export function prioritizeFollowUps(rows,today){
  return [...rows].sort((a,b)=>{
    const dateOrder=joiningDate(a).localeCompare(joiningDate(b));
    if(dateOrder)return dateOrder;
    const aOverdue=Boolean(a.follow_on && a.follow_on<today), bOverdue=Boolean(b.follow_on && b.follow_on<today);
    return Number(bOverdue)-Number(aOverdue);
  });
}


export function canBookEnquiry(row){
  return row.kind==='enquiry'&&Number(row.beds)===1&&row.stay_type!=='short'&&!isFallbackMatch(row)&&!row.nonac_alternative;
}
export function shortEnquiryReply(row,first,fmtDate){
  const pref=({ac:'AC ',nonac:'non-AC '})[row.room_type]||'';
  return 'Hi '+first+', thanks for your enquiry. We’ll check '+row.beds+' '+pref+(row.beds===1?'bed':'beds')+' for your short stay from '+fmtDate(row.target_date)+' to '+fmtDate(row.checkout_date)+'. We’ll confirm availability for the full stay before booking.';
}
export function nonAcAlternativeReply(row,first,fmtDate){
  const a=row.nonac_alternative, count=Number(a.count), free=Number(a.free_count)||0;
  const qty=count===1?'one non-AC bed':count+' non-AC beds';
  let availability=free===count?'We currently have ':'We expect ';
  availability+=qty+' at '+a.property_name+' for '+fmtDate(row.target_date)+(free<count?', subject to checkout':'')+'.';
  return 'Hi '+first+', thanks for your enquiry. We do not have a confirmed full AC option for your requested date. '+availability+
    (row.split_rooms&&count>1?' Beds may be in separate rooms.':'')+' Would you be comfortable with non-AC? If you join, we can keep your AC request open and check for a shift when available. An AC shift is not guaranteed.';
}
export function fallbackMatchLabel(row,fmtDate){
  if(row.match_kind==='nonac_alternative'&&row.nonac_alternative)return 'Non-AC alternative · '+row.nonac_alternative.count+' bed(s) · Guest confirmation needed';
  const now=Number(row.match_free_count)||0, byDate=Number(row.match_count)||0;
  const total=Number(row.match_total_count)||byDate, requested=Number(row.beds);
  const parts=[byDate>0?byDate+' of '+requested+' by '+fmtDate(row.target_date):'No beds for '+fmtDate(row.target_date)];
  if(now>0)parts.push(bedCount(now)+' available now');
  if(byDate>now)parts.push(bedCount(byDate-now)+' expected');
  if(total>byDate&&row.match_later_on)parts.push(bedCount(total-byDate)+(byDate?' more':'')+' expected by '+fmtDate(row.match_later_on));
  if(total<requested)parts.push(bedCount(requested-total)+' still needed');
  if(row.match_split)parts.push('Separate rooms');
  return parts.join(' · ');
}
export function fallbackEnquiryReply(row,first,fmtDate){
  if(row.nonac_alternative)return nonAcAlternativeReply(row,first,fmtDate);
  const now=Number(row.match_free_count)||0, byDate=Number(row.match_count)||0;
  const total=Number(row.match_total_count)||byDate, requested=Number(row.beds);
  const preference=({ac:'AC ',nonac:'non-AC '})[row.room_type]||'';
  const qty=n=>n+' '+preference+(n===1?'bed':'beds');
  const parts=['Hi '+first+', thanks for your enquiry.'];
  if(row.match_property)parts.push('At '+row.match_property+':');
  if(!byDate)parts.push('We don’t currently have availability for your requested move-in on '+fmtDate(row.target_date)+'.');
  if(now>0)parts.push('We currently have '+qty(now)+' available for '+fmtDate(row.target_date)+'.');
  if(byDate>now)parts.push('We expect '+qty(byDate-now)+(now?' more':'')+' by '+fmtDate(row.target_date)+', subject to checkout.');
  if(total>byDate&&row.match_later_on)parts.push((byDate?'A further ':'We expect ')+qty(total-byDate)+(byDate?' may be available by ':' to become available by ')+fmtDate(row.match_later_on)+', subject to checkout.');
  if(total<requested)parts.push('We’re still checking availability for the remaining '+qty(requested-total)+'.');
  if(row.match_split)parts.push('These would be in separate rooms. A later room change is not guaranteed.');
  parts.push('Would this option work for you?');
  return parts.join(' ');
}

export function exactEnquiryReply(row,first,fmtDate){
  if(row.stay_type==='short')return shortEnquiryReply(row,first,fmtDate);
  if(row.nonac_alternative)return nonAcAlternativeReply(row,first,fmtDate);
  const type=({ac:'AC ',nonac:'non-AC '})[row.room_type]||'';
  const requested=Number(row.beds)||1, free=Number(row.match_free_count)||0;
  const qty=n=>(n===1?'a':String(n))+' '+type+(n===1?'bed':'beds');
  const date=fmtDate(row.target_date),greeting='Hi '+first+', thanks for your enquiry. ';
  const visit=' Would you be able to visit and confirm your booking?';
  if(row.match_kind==='free')return greeting+'We currently have '+qty(requested)+' available for your move-in on '+date+'.'+visit;
  if(row.match_kind==='notice'||row.match_kind==='short'){
    const text=free>0&&free<requested
     ?'We have '+qty(free)+' available now and expect '+qty(requested-free)+' more by '+date+', subject to checkout.'
     :'We expect '+qty(requested)+' to be available for your move-in on '+date+', subject to checkout.';
    return greeting+text+visit;
  }
  if(row.match_kind==='relocate')return greeting+'We may be able to arrange '+qty(requested)+' for your move-in on '+date+'.'+visit;
  return greeting+'We’re checking availability for '+qty(requested)+' from '+date+'. We’ll update you once available.';
}
