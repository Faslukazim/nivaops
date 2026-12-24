// One compact, latest pending update per open enquiry. Distinct submissions
// remain in the server audit table; they never increase demand counts.
export function indexWebsiteRevisions(rows){
  if(!Array.isArray(rows))return null;
  return Object.fromEntries(rows.filter(r=>r?.followup_id&&r?.id&&r.requested).map(r=>[r.followup_id,r]));
}
export function revisionPayload(row){
  return {contact_name:row.contact_name,room_type:row.room_type,beds:Number(row.beds),split_rooms:Boolean(row.split_rooms),...(row.stay_type==='short'?{stay_type:'short',checkout_date:row.checkout_date}:{})};
}
export function revisionDescription(payload){
  const room={ac:'AC',nonac:'Non-AC',any:''}[payload.room_type]||'';
  const beds=Number(payload.beds);
  return [payload.stay_type==='short'?'Short stay · Checkout '+payload.checkout_date:null,beds+(room?' '+room:'')+(beds===1?' bed':' beds'),beds>1?(payload.split_rooms?'Separate rooms OK':'Same room'):null].filter(Boolean).join(' · ');
}
export function prioritizeUpdatedEnquiries(rows,revisions){
  return [...rows].sort((a,b)=>Number(Boolean(revisions?.[b.id]))-Number(Boolean(revisions?.[a.id])));
}
