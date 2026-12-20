import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Btn, normalizePhone } from './ui';
import { dateInIndia } from '../utils/receiptDate';
import { whatsapp } from '../utils/staybMessage';

const ORG='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
const field='min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-2 text-sm text-ink';
const day=d=>new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
const type={ac:'AC',nonac:'Non-AC',any:'Any'};
const status={waiting:'Waiting',offered:'Offered',booked:'Booked elsewhere in NivaOps',closed:'Closed'};

export function FollowUpQueue({ websiteRequest, clearWebsiteRequest }) {
 const [items,setItems]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [token,reload]=useState(0),[version,bump]=useState(0),[limit,setLimit]=useState(8);
 const [filter,setFilter]=useState('attention');
 const [date,setDate]=useState(dateInIndia);
 const [open,setOpen]=useState(false),[links,setLinks]=useState({});
 const heading=useRef(null);
 useEffect(()=>{
  if(!websiteRequest)return;
  setOpen(true);setDate(dateInIndia());setError('');
  heading.current?.scrollIntoView({block:'nearest'});
 },[websiteRequest,version]);
 useEffect(()=>{
  if(!open||!supabase)return;
  let active=true;
  supabase.rpc('stayb_followup_queue',{p_due_only:false}).then(({data,error:err})=>{
   if(!active)return;
   if(err||!Array.isArray(data)){setError('Could not load follow-ups. Refresh and try again.');return;}
   setItems(data);
  }).catch(()=>{if(active)setError('Could not load follow-ups. Refresh and try again.');});
  return ()=>{active=false;};
 },[open,token]);
 const reset=()=>reload(n=>n+1);
 function fail(msg){setError(msg);}
 async function addWebsite(e){
  e.preventDefault();if(!websiteRequest||busy)return;
  const r=websiteRequest;
  const phone=normalizePhone(r.phone).replace(/\D/g,'');
  if(!/^[1-9][0-9]{9,14}$/.test(phone)){fail('The website request needs a valid WhatsApp number.');return;}
  setBusy(true);setError('');
  try{
    const result=await supabase.from('stayb_followups').insert({organization_id:ORG,source:'website',source_request_id:r.id,
      kind:'enquiry',contact_name:r.full_name.trim(),phone,room_type:r.plan==='ac'?'ac':'nonac',
      property_id:r.property_id,beds:1,target_date:r.arrival,follow_on:date});
    if(result.error){if(result.error.code==='23505')throw Error('There is already an open follow-up for this guest.');throw Error('Could not save the follow-up.');}
    clearWebsiteRequest();reset();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function update(id,changes){
  if(busy)return;setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.from('stayb_followups').update(changes).eq('id',id).in('status',['waiting','offered']).select('id').maybeSingle();
   if(err||!data)throw Error('Could not update this follow-up. Refresh and try again.');
   setLinks(x=>({...x,[id]:null}));reset();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function prepare(row){
  if(busy)return;setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.from('stayb_followups').select('phone,contact_name,status').eq('id',row.id).in('status',['waiting','offered']).maybeSingle();
   if(err||!data?.phone)throw Error('Could not open contact details.');
   const first=data.contact_name.trim().split(/\s+/)[0];
   const msg=row.kind==='shift'
    ? 'Hi '+first+', are you still looking to shift to an '+(row.room_type==='ac'?'AC room':'alternative room')+' around '+day(row.target_date)+'? I’ll check what’s available.'
    : 'Hi '+first+', are you still looking for '+row.beds+' '+(row.room_type==='any'?'':type[row.room_type]+' ')+(row.beds===1?'bed':'beds')+' from '+day(row.target_date)+'? I’ll check what’s available.';
   setLinks(x=>({...x,[row.id]:whatsapp(normalizePhone(data.phone),msg)}));
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 const all=items??[];
 const due=all.filter(x=>x.due),possible=all.filter(x=>x.possible);
 const visible=filter==='attention'?all.filter(x=>x.due||x.possible):all;
 return <details ref={heading} id="stayb-enquiry-queue" className="mt-3 rounded-xl border border-border p-3"
  open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
   <summary className="cursor-pointer font-semibold text-ink">Follow-up queue{items&&due.length>0?' · '+due.length+' due':''}</summary>
   <p className="mt-2 text-sm text-slate2">Website enquiries and WhatsApp follow-ups. Possible matches are based on beds free now and not held for a booking. Verify the date before offering.</p>
   {websiteRequest&&<form onSubmit={addWebsite} className="mt-3 space-y-2 border-t border-border pt-3">
     <p className="text-sm font-semibold">Track {websiteRequest.full_name} · {day(websiteRequest.arrival)}</p>
     <label className="block text-sm">Follow-up date<input className={field} type="date" min={dateInIndia()} value={date} required onChange={e=>setDate(e.target.value)}/></label>
     <div className="flex flex-wrap gap-2"><Btn type="submit" variant="secondary" disabled={busy}>Save follow-up</Btn>
       <Btn type="button" onClick={()=>{clearWebsiteRequest();bump(x=>x+1);}}>Cancel</Btn></div>
   </form>}
   <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
     <button type="button" aria-pressed={filter==='attention'} onClick={()=>{setFilter('attention');setLimit(8);}}>Needs attention</button>
     <button type="button" aria-pressed={filter==='all'} onClick={()=>{setFilter('all');setLimit(8);}}>All open</button>
     <button type="button" className="underline" disabled={busy} onClick={()=>{setError('');reset();}}>Refresh</button>
   </div>
   {error&&<p className="mt-2 text-sm text-coral" role="alert">{error}</p>}
   {items==null&&!error?<p className="mt-2 text-sm text-slate2">Loading…</p>:<p className="mt-2 text-sm text-slate2">{due.length} due · {possible.length} possible</p>}
   {items&&visible.length===0&&<p className="mt-2 text-sm text-slate2">{filter==='attention'?'Nothing needs attention right now.':'No open follow-ups.'}</p>}
   <ul className="mt-2 divide-y divide-border">
   {visible.slice(0,limit).map(row=><li className="py-3 text-sm" key={row.id}>
     <div className="flex flex-wrap items-start justify-between gap-2"><strong className="break-words">{row.contact_name}</strong>
       <span className="text-slate2">{row.possible?'Possible fit':status[row.status]}</span></div>
     <p className="mt-1 text-slate2">{row.kind==='shift'?'Room shift · ':''}{row.beds} {type[row.room_type]} {row.beds===1?'bed':'beds'} · Wants {day(row.target_date)}</p>
     <p className="text-slate2">{row.due?'Due · ':''}Follow up {day(row.follow_on)}{row.beds>1?(row.split_rooms?' · Separate rooms OK':' · Same room unless confirmed') : ''}</p>
     <div className="mt-2 flex flex-wrap gap-2">
       {links[row.id]?<a href={links[row.id]} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-semibold text-ink underline">Open WhatsApp draft</a>:
         <Btn type="button" variant="secondary" disabled={busy} onClick={()=>prepare(row)}>Prepare reply</Btn>}
       <details className="min-w-[7rem] max-w-full">
         <summary className="flex min-h-11 cursor-pointer items-center px-2">Update</summary>
         <div className="space-y-2 pb-1">
           <label className="block">Next follow-up<input aria-label={'Follow-up date for '+row.contact_name} className={field} type="date" disabled={busy}
             defaultValue={row.follow_on} onBlur={e=>{if(e.target.value&&e.target.value!==row.follow_on)update(row.id,{follow_on:e.target.value});}}/></label>
           <label className="block">Status<select aria-label={'Status for '+row.contact_name} className={field} value={row.status} disabled={busy}
             onChange={e=>update(row.id,{status:e.target.value})}>{Object.entries(status).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
           {row.beds>1&&<label className="flex items-center gap-2"><input type="checkbox" checked={row.split_rooms} disabled={busy}
             onChange={e=>update(row.id,{split_rooms:e.target.checked})}/>Separate rooms accepted</label>}
           <p className="text-xs text-slate2">These changes track the enquiry only. Create any booking separately.</p>
         </div>
       </details>
     </div>
   </li>)}
   </ul>
   {limit<visible.length&&<button className="text-sm underline" type="button" onClick={()=>setLimit(n=>n+8)}>Show more</button>}
 </details>;
}
