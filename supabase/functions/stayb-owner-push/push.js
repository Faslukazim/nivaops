export function normalizeSubscription(raw) {
  if (!raw || typeof raw !== 'object') throw Error('Invalid subscription');
  const endpoint = String(raw.endpoint || '');
  const u = new URL(endpoint);
  const host = u.hostname.toLowerCase();
  // Standards-compatible Apple, Google and Mozilla push endpoints only.
  const allowed = host.endsWith('.push.apple.com') || host === 'fcm.googleapis.com' ||
    host === 'updates.push.services.mozilla.com' || host.endsWith('.notify.windows.com');
  if (!allowed || u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || endpoint.length > 2048)
    throw Error('Unsupported notification endpoint');
  const p256dh=String(raw.keys?.p256dh||''),auth=String(raw.keys?.auth||'');
  if (!/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth))
    throw Error('Invalid notification keys');
  return {endpoint,keys:{p256dh,auth}};
}
export function makePayload(changes) {
  const n=changes.length, r=changes[0]||{};
  const type=({ac:'AC',nonac:'Non-AC'})[r.type]||'';
  const beds=Number(r.beds)||1;
  const date=/^\d{4}-\d{2}-\d{2}$/.test(r.arrival||'')
    ? new Date(r.arrival+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'}) : '';
  const label=[beds+' '+type+(beds===1?' bed':' beds'),date].filter(Boolean).join(' · ').replace(/  +/g,' ');
  const situation=({free:'Available now',notice:'Expected vacancy',short:'After short stay',relocate:'Short-stay relocation needed',alternative:'Separate-room alternative',staged:'Staged option',partial:'Partial match',none:'No exact match yet'})[r.kind]||'Check availability';
  const isFallback=['alternative','staged','partial'].includes(r.kind);
  const byDate=Number(r.count)||0,total=Number(r.total)||byDate,free=Number(r.free)||0;
  const option=isFallback&&total>0
    ? situation+' · '+(byDate>0?byDate+' of '+beds+' by move-in':'none by move-in')+(free>0?' ('+free+' free now)':'')+
      (byDate>free?' · checkout pending':'')+(total>byDate&&r.later?' · '+(total-byDate)+' expected by '+r.later:'')+
      ((r.split===true||r.split==='true')&&r.kind!=='alternative'?' · separate rooms':'')
    : situation;
  const title=n>1?'StayB: '+n+' enquiry updates':r.event==='new'?'New StayB enquiry':'StayB vacancy match';
  const body=n>1?'Review new enquiries and availability in NivaOps.':label+' · '+option+(r.property?' · '+r.property:'');
  const waiting=changes.every(x=>x.kind==='none');
  return {title,body,tag:'stayb-enquiry',url:waiting?'/?enquiries=1&view=waiting':'/?enquiries=1'};
}
export const testPayload={title:'NivaOps test notification',body:'Enquiry alerts are ready on this device.',tag:'stayb-test',url:'/?enquiries=1'};
