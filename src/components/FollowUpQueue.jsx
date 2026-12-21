import { useEffect, useRef, useState } from 'react';
import { Ellipsis, MessageCircle, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Btn, normalizePhone } from './ui';
import { dateInIndia } from '../utils/receiptDate';
import { whatsapp } from '../utils/staybMessage';
import { isVacancyMatch } from '../utils/enquiryMatches';

const ORG='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
const field='min-h-11 block w-full min-w-0 max-w-full rounded-xl border border-border bg-white px-2 text-sm text-ink';
const day=d=>new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
const shortDay=d=>new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',...(d.slice(0,4)!==dateInIndia().slice(0,4)?{year:'numeric'}:{}),timeZone:'Asia/Kolkata'});
const type={ac:'AC',nonac:'Non-AC',any:''};
const status={waiting:'Waiting',offered:'Offered',booked:'Booked',closed:'Closed'};

function FollowUpEditor({row,busy,save,close,remove}){
 const [draft,setDraft]=useState(()=>({status:row.status,split_rooms:row.split_rooms}));
 const [confirmDelete,setConfirmDelete]=useState(false);
 const changes=Object.fromEntries(Object.entries(draft).filter(([key,value])=>row[key]!==value));
 const change=(key,value)=>setDraft(prev=>({...prev,[key]:value}));
 const noun=row.kind==='shift'?'room-shift request':'enquiry';
 if(confirmDelete)return <div role="group" aria-label={'Confirm deletion for '+row.contact_name} className="mt-2 space-y-2 border-t border-border pt-3">
   <p className="break-words font-semibold">Delete {row.contact_name}’s {noun}?</p>
   <p className="text-xs text-slate2">This only removes the follow-up. It can’t be undone.</p>
   <div className="flex flex-wrap items-center gap-x-4">
     <button type="button" className="min-h-11 font-semibold text-coral underline underline-offset-4 disabled:opacity-50" disabled={busy} onClick={remove}>
       {busy?'Deleting…':'Confirm delete'}
     </button>
     <button type="button" className="min-h-11 underline underline-offset-4" disabled={busy} onClick={()=>setConfirmDelete(false)}>Cancel</button>
   </div>
 </div>;
 return <form className="mt-2 grid min-w-0 gap-2 border-t border-border pt-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();if(Object.keys(changes).length)save(changes);}}>
   <label className="block min-w-0">Status<select aria-label={'Status for '+row.contact_name} className={field} value={draft.status}
     disabled={busy} onChange={e=>change('status',e.target.value)}>{Object.entries(status).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   {row.beds>1&&<label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={draft.split_rooms}
     disabled={busy} onChange={e=>change('split_rooms',e.target.checked)}/>Separate rooms OK</label>}
   {draft.status==='booked'&&<p className="text-xs text-slate2 sm:col-span-2">Use only if the booking already exists.</p>}
   <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
     <Btn type="submit" variant="secondary" disabled={busy||!Object.keys(changes).length}>Save</Btn>
     <button type="button" className="min-h-11 underline underline-offset-4" disabled={busy} onClick={close}>Cancel</button>
     <button type="button" className="min-h-11 text-coral underline underline-offset-4" disabled={busy} onClick={()=>setConfirmDelete(true)}>Delete</button>
   </div>
 </form>;
}

export function FollowUpQueue({ active, websiteRequest, clearWebsiteRequest, refreshRequests, openMatchesRequest }) {
 const [items,setItems]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [loadFailed,setLoadFailed]=useState(false);
 const [token,reload]=useState(0),[limit,setLimit]=useState(8);
 const [filter,setFilter]=useState('attention');
 const [editing,setEditing]=useState(null),[links,setLinks]=useState({});
 const heading=useRef(null);
 useEffect(()=>{
  if(!openMatchesRequest)return;
  setFilter('attention');setEditing(null);setLimit(8);reload(n=>n+1);
 },[openMatchesRequest]);
 useEffect(()=>{
  if(!websiteRequest)return;
  setEditing(null);setError('');
  heading.current?.scrollIntoView({block:'nearest'});
 },[websiteRequest]);
 useEffect(()=>{
  if(!active||!supabase)return;
  let current=true;
  supabase.rpc('stayb_vacancy_followups').then(({data,error:err})=>{
   if(!current)return;
   if(err||!Array.isArray(data)){setLoadFailed(true);return;}
   setLoadFailed(false);setItems(data);
  }).catch(()=>{if(current)setLoadFailed(true);});
  return ()=>{current=false;};
 },[active,token]);
 useEffect(()=>{
  if(!active)return;
  const refreshVisible=()=>{if(document.visibilityState==='visible')reload(n=>n+1);};
  const timer=window.setInterval(refreshVisible,60000);
  window.addEventListener('focus',refreshVisible);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refreshVisible);};
 },[active]);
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
      property_id:r.property_id,beds:1,target_date:r.arrival,follow_on:dateInIndia()});
    if(result.error){if(result.error.code==='23505')throw Error('There is already an open follow-up for this guest.');throw Error('Could not save the follow-up.');}
    clearWebsiteRequest();reset();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function update(id,changes){
  if(busy)return;setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.from('stayb_followups').update(changes).eq('id',id).in('status',['waiting','offered']).select('id').maybeSingle();
   if(err||!data)throw Error('Could not update this follow-up. Refresh and try again.');
   setLinks(x=>({...x,[id]:null}));setEditing(null);reset();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function remove(id){
  if(busy)return;
  setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.rpc('stayb_delete_followup',{p_followup_id:id});
   if(err)throw Error('Could not delete this follow-up. Try again.');
   if(data!==true){setEditing(null);reset();throw Error('This follow-up is no longer open.');}
   setItems(current=>current?.filter(row=>row.id!==id)??null);
   setLinks(current=>({...current,[id]:null}));
   setEditing(null);reset();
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
 const attention=all.filter(isVacancyMatch);
 const visible=filter==='attention'?attention:all;
 const choose=next=>{setFilter(next);setLimit(8);setEditing(null);};
 return <section ref={heading} id="stayb-enquiry-queue" aria-label="Follow-ups" className="min-w-0">
   {websiteRequest&&<form onSubmit={addWebsite} className="grid min-w-0 gap-2 border-b border-border py-3">
     <p className="break-words text-sm font-semibold">Track {websiteRequest.full_name} · {shortDay(websiteRequest.arrival)}</p>
     <div className="flex flex-wrap items-center gap-3"><Btn type="submit" variant="secondary" disabled={busy}>Track enquiry</Btn>
       <button type="button" className="min-h-11 text-sm underline underline-offset-4" disabled={busy} onClick={()=>{clearWebsiteRequest();setError('');}}>Cancel</button></div>
   </form>}
   <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border">
     <div className="flex min-w-0 flex-wrap gap-x-4 text-sm" role="group" aria-label="Filter follow-ups">
       <button type="button" aria-pressed={filter==='attention'} className="min-h-11 text-slate2 aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:underline underline-offset-4"
         onClick={()=>choose('attention')}>To do{items?' '+attention.length:''}</button>
       <button type="button" aria-pressed={filter==='all'} className="min-h-11 text-slate2 aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:underline underline-offset-4"
         onClick={()=>choose('all')}>All{items?' '+all.length:''}</button>
     </div>
     <button type="button" aria-label="Refresh enquiries" title="Refresh" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center" disabled={busy}
       onClick={()=>{setError('');reset();refreshRequests?.();}}><RefreshCw size={16} aria-hidden="true"/></button>
   </div>
   {error&&<p className="mt-2 text-sm text-coral" role="alert">{error}</p>}
   {loadFailed&&<p className="mt-2 text-sm text-coral" role="alert">Could not refresh matches. Try again before offering a bed.</p>}
   {items==null&&!loadFailed&&!error&&<p className="py-3 text-sm text-slate2" role="status">Loading…</p>}
   {items&&visible.length===0&&<p className="py-3 text-sm text-slate2">{filter==='attention'?'No matching vacancies yet.':'No open follow-ups.'}</p>}
   <ul className="divide-y divide-border">
   {visible.slice(0,limit).map(row=><li className="min-w-0 pt-2.5 pb-1 text-sm" key={row.id}>
     <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
       <strong className="min-w-0 break-words">{row.contact_name}</strong>
       <span className="text-xs text-slate2">{[row.match_kind==='notice'?'On notice':row.match_kind==='free'?'Free now':null,row.status==='offered'||!row.match_kind?status[row.status]:null].filter(Boolean).join(' · ')}</span>
     </div>
     <p className="mt-0.5 break-words text-xs text-slate2">
       {[row.kind==='shift'?'Room shift':null,row.beds+(type[row.room_type]?' '+type[row.room_type]:'')+(row.beds===1?' bed':' beds'),shortDay(row.target_date),
       row.beds>1?(row.split_rooms?'Separate rooms OK':'Same room'):null,row.match_kind==='notice'?'Expected '+shortDay(row.match_available_on):null].filter(Boolean).join(' · ')}
     </p>
     <div className="flex items-center justify-between gap-2">
       {links[row.id]?<a href={links[row.id]} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><MessageCircle size={15} aria-hidden="true"/>WhatsApp</a>:
         <button type="button" className="inline-flex min-h-11 items-center gap-1.5 rounded font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50" disabled={busy} onClick={()=>prepare(row)}><MessageCircle size={15} aria-hidden="true"/>Reply</button>}
       <button type="button" aria-label={'Update '+row.contact_name+'’s follow-up'} title="Update follow-up" aria-expanded={editing===row.id} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-slate2 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50" disabled={busy}
         onClick={()=>{setError('');setEditing(editing===row.id?null:row.id);}}><Ellipsis size={18} aria-hidden="true"/></button>
     </div>
     {editing===row.id&&<FollowUpEditor row={row} busy={busy} save={changes=>update(row.id,changes)} remove={()=>remove(row.id)} close={()=>setEditing(null)}/>}
   </li>)}
   </ul>
   {visible.slice(0,limit).some(row=>row.match_kind)&&<p className="pb-2 text-xs text-slate2">Verify the date before offering. Notice does not confirm checkout.</p>}
   {limit<visible.length&&<button className="min-h-11 text-sm underline" type="button" onClick={()=>setLimit(n=>n+8)}>Show more</button>}
 </section>;
}
