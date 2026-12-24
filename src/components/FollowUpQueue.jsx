import { useEffect, useRef, useState } from 'react';
import { Ellipsis, MessageCircle, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Btn, normalizePhone } from './ui';
import ActionSheet from './ActionSheet';
import { dateInIndia } from '../utils/receiptDate';
import { whatsapp } from '../utils/staybMessage';
import { indexWebsiteRevisions, revisionPayload, revisionDescription } from '../utils/websiteEnquiryRevision';
import { isVacancyMatch, isFallbackMatch, fallbackMatchLabel, fallbackEnquiryReply, exactEnquiryReply, isFollowUpDue, prioritizeFollowUps, canBookEnquiry } from '../utils/enquiryMatches';

const ORG='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
const field='min-h-11 block w-full min-w-0 max-w-full rounded-xl border border-border bg-white px-2 text-sm text-ink';
const day=d=>new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'});
const offsetDate=(d,n)=>{const ms=Date.parse((d||'')+'T00:00Z');return Number.isFinite(ms)?new Date(ms+n*86400000).toISOString().slice(0,10):undefined;};
const shortDay=d=>new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',...(d.slice(0,4)!==dateInIndia().slice(0,4)?{year:'numeric'}:{}),timeZone:'Asia/Kolkata'});
const type={ac:'AC',nonac:'Non-AC',any:''};
const status={waiting:'Waiting',offered:'Offered',booked:'Booked',closed:'Closed'};

function enquiryReply(row,first,formatDate=day){
 if(isFallbackMatch(row))return fallbackEnquiryReply(row,first,formatDate);
 return exactEnquiryReply(row,first,formatDate);
}

function FollowUpEditor({row,busy,save,close,remove}){
 const [draft,setDraft]=useState(()=>({status:row.status,split_rooms:row.split_rooms,target_date:row.target_date,room_type:row.room_type,beds:row.beds,follow_on:row.follow_on,...(row.stay_type==='short'?{checkout_date:row.checkout_date}:{})}));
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
   <label className="block min-w-0">Move-in date<input type="date" required min={row.target_date<dateInIndia()?row.target_date:dateInIndia()} className={field+' appearance-none box-border'} value={draft.target_date} disabled={busy} onChange={e=>change('target_date',e.target.value)}/></label>
   {row.stay_type==='short'&&<label className="block min-w-0">Checkout date<input type="date" required min={offsetDate(draft.target_date,1)} max={offsetDate(draft.target_date,365)} className={field+' appearance-none box-border'} value={draft.checkout_date} disabled={busy} onChange={e=>change('checkout_date',e.target.value)}/></label>}
   {draft.follow_on&&<label className="block min-w-0">Next follow-up<input type="date" required min={row.follow_on<dateInIndia()?row.follow_on:dateInIndia()} className={field+' appearance-none box-border'} value={draft.follow_on} disabled={busy} onChange={e=>change('follow_on',e.target.value)}/></label>}
   <label className="block min-w-0">Room preference<select className={field} value={draft.room_type} disabled={busy} onChange={e=>change('room_type',e.target.value)}><option value="any">Any room</option><option value="ac">AC</option><option value="nonac">Non-AC</option></select></label>
   <label className="block min-w-0">Beds<input type="number" required min="1" max="103" className={field} value={draft.beds} disabled={busy} onChange={e=>setDraft(prev=>({...prev,beds:Number(e.target.value),split_rooms:Number(e.target.value)>1&&prev.split_rooms}))}/></label>
   {draft.beds>1&&<label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={draft.split_rooms}
     disabled={busy} onChange={e=>change('split_rooms',e.target.checked)}/>Separate rooms OK</label>}
   {draft.status==='booked'&&<p className="text-xs text-slate2 sm:col-span-2">Use only if all requested beds are already booked.</p>}
   <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
     <Btn type="submit" variant="secondary" disabled={busy||!Object.keys(changes).length}>Save</Btn>
     <button type="button" className="min-h-11 underline underline-offset-4" disabled={busy} onClick={close}>Cancel</button>
     <button type="button" className="min-h-11 text-coral underline underline-offset-4" disabled={busy} onClick={()=>setConfirmDelete(true)}>Delete</button>
   </div>
 </form>;
}

export function FollowUpQueue({ active, websiteRequest, clearWebsiteRequest, refreshRequests, openMatchesRequest, onBook, onChanged, selectedFilter, onCounts, show=true, refreshKey }) {
 const [items,setItems]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [loadFailed,setLoadFailed]=useState(false);
 const [revisions,setRevisions]=useState(null),[revisionFailed,setRevisionFailed]=useState(false);
 const [token,reload]=useState(0),[limit,setLimit]=useState(8);
 const [localFilter,setFilter]=useState('attention');
 const filter=selectedFilter??localFilter;
 const [editing,setEditing]=useState(null),[links,setLinks]=useState({});
 const heading=useRef(null);
 useEffect(()=>{
  if(!openMatchesRequest)return;
  setFilter(openMatchesRequest.filter==='all'?'all':'attention');setEditing(null);setLimit(8);reload(n=>n+1);
 },[openMatchesRequest]);
 useEffect(()=>{
  if(!websiteRequest)return;
  setEditing(null);setError('');
  heading.current?.scrollIntoView({block:'nearest'});
 },[websiteRequest]);
 useEffect(()=>{
  if(!active||!supabase)return;
  let current=true;
  Promise.all([supabase.rpc('stayb_vacancy_followups'),supabase.rpc('stayb_website_enquiry_revisions')]).then(([matches,updates])=>{
   if(!current)return;
   if(matches.error||!Array.isArray(matches.data)){setLoadFailed(true);}
   else {setLoadFailed(false);setItems(matches.data);}
   const indexed=!updates.error&&indexWebsiteRevisions(updates.data);
   if(!indexed){setRevisionFailed(true);}
   else {setRevisions(indexed);setRevisionFailed(false);}
   setLinks({});
  }).catch(()=>{if(current){setLoadFailed(true);setRevisionFailed(true);setLinks({});}});
  return ()=>{current=false;};
 },[active,token,refreshKey]);
 useEffect(()=>{
  if(!active)return;
  const refreshVisible=()=>{if(document.visibilityState==='visible')reload(n=>n+1);};
  const timer=window.setInterval(refreshVisible,60000);
  window.addEventListener('focus',refreshVisible);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',refreshVisible);};
 },[active]);
 const reset=()=>reload(n=>n+1);
 function fail(msg){setError(msg);}
 async function review(row,revision,action){
  if(busy||!revision)return;setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.rpc('stayb_review_website_enquiry_revision',{
     p_revision:revision.id,p_action:action,p_expected:revisionPayload(row)
   });
   if(err||data!==true)throw Error(err?.message||'Could not review this update. Refresh and try again.');
   setRevisions(prev=>{const copy={...(prev||{})};delete copy[row.id];return copy;});
   setLinks(x=>({...x,[row.id]:null}));setEditing(null);reset();onChanged?.();
  }catch(err){fail(err.message);reset();}finally{setBusy(false);}
 }
 async function checkRevision(row,updates){
  if(updates.error||!Array.isArray(updates.data))throw Error('Could not verify enquiry updates. Refresh before continuing.');
  const newest=indexWebsiteRevisions(updates.data)?.[row.id];
  setRevisions(prev=>{const copy={...(prev||{})};if(newest)copy[row.id]=newest;else delete copy[row.id];return copy;});
  if(newest){setEditing(row.id);throw Error('Guest updated the requirements. Review the update before replying or booking.');}
 }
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
    clearWebsiteRequest();reset();onChanged?.();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function update(id,changes){
  if(busy)return;setBusy(true);setError('');
  try{
   const {data,error:err}=await supabase.from('stayb_followups').update(changes).eq('id',id).in('status',['waiting','offered']).select('id').maybeSingle();
   if(err||!data)throw Error('Could not update this follow-up. Refresh and try again.');
   setLinks(x=>({...x,[id]:null}));setEditing(null);reset();onChanged?.();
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
   setEditing(null);reset();onChanged?.();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function prepare(row){
  if(busy)return;setBusy(true);setError('');
  try{
   const [{data,error:err},{data:matches,error:matchError},updates]=await Promise.all([
    supabase.from('stayb_followups').select('phone,contact_name,status').eq('id',row.id).in('status',['waiting','offered']).maybeSingle(),
    supabase.rpc('stayb_vacancy_followups'),
    supabase.rpc('stayb_website_enquiry_revisions',{p_followup_id:row.id})
   ]);
   await checkRevision(row,updates);
   if(err||!data?.phone)throw Error('Could not open contact details.');
   if(matchError||!Array.isArray(matches))throw Error('Could not refresh availability. Please try again.');
   const latest=matches.find(item=>item.id===row.id);
   if(!latest)throw Error('This follow-up is no longer open. Refresh and try again.');
   setItems(matches);
   const first=data.contact_name.trim().split(/\s+/)[0];
   const msg=latest.kind==='shift'
    ? 'Hi '+first+', are you still looking to shift to an '+(latest.room_type==='ac'?'AC room':'alternative room')+' around '+day(latest.target_date)+'? I’ll check what’s available.'
    : enquiryReply(latest,first);
   const url=whatsapp(normalizePhone(data.phone),msg);setLinks({[row.id]:url});
   window.location.assign(url);
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function retainAcShift(row){
  if(busy||!window.confirm('Confirm the guest agreed to non-AC, has checked in, and still wants AC. Keep the AC shift request?'))return;
  setBusy(true);setError('');
  try{
    const updates=await supabase.rpc('stayb_website_enquiry_revisions',{p_followup_id:row.id});
    await checkRevision(row,updates);
    const {data,error:err}=await supabase.rpc('stayb_keep_ac_shift_after_nonac_checkin',{p_followup:row.id,p_guest_accepted:true});
    if(err||!data)throw Error(err?.message||'Could not save the AC room-shift request.');
    setEditing(null);reset();onChanged?.();
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 async function book(row){
  if(busy||!canBookEnquiry(row))return;
  setBusy(true);setError('');
  try{
   const [{data,error:err},{data:matches,error:matchError},updates]=await Promise.all([
     supabase.from('stayb_followups').select('id,phone,contact_name,kind,beds,target_date,room_type,property_id,status,stay_type').eq('id',row.id).in('status',['waiting','offered']).maybeSingle(),
     supabase.rpc('stayb_vacancy_followups'),
     supabase.rpc('stayb_website_enquiry_revisions',{p_followup_id:row.id})
   ]);
   await checkRevision(row,updates);
   if(err||!data||!canBookEnquiry(data))throw Error('Enquiry changed. Refresh before booking.');
   if(matchError||!Array.isArray(matches))throw Error('Could not refresh availability. Please try again.');
   const latest=matches.find(item=>item.id===row.id);
   if(!latest)throw Error('Enquiry changed. Refresh before booking.');
   setItems(matches);
   if(!canBookEnquiry(latest))throw Error('Review the guest’s requirements and confirm a suitable option before booking.');
   setEditing(null);
   onBook?.({...data,match_property_id:latest.match_property_id});
  }catch(err){fail(err.message);}finally{setBusy(false);}
 }
 const all=items??[];
 const today=dateInIndia();
 const attention=prioritizeFollowUps(all.filter(isVacancyMatch),today);
 const waiting=prioritizeFollowUps(all.filter(row=>!isVacancyMatch(row)),today);
 const visible=filter==='attention'?attention:waiting;
 useEffect(()=>{if(items)onCounts?.({attention:attention.length,waiting:waiting.length,
   attentionUpdates:attention.filter(r=>revisions?.[r.id]).length,waitingUpdates:waiting.filter(r=>revisions?.[r.id]).length});},[items,revisions,onCounts]);
 useEffect(()=>{setEditing(null);setLimit(8);},[filter,show]);
 if(!show)return null;
 const choose=next=>{setFilter(next);setLimit(8);setEditing(null);};
 return <section ref={heading} id="stayb-enquiry-queue" aria-label="Follow-ups" className="min-w-0">
   {websiteRequest&&<form onSubmit={addWebsite} className="grid min-w-0 gap-2 border-b border-border py-3">
     <p className="break-words text-sm font-semibold">Track {websiteRequest.full_name} · {shortDay(websiteRequest.arrival)}</p>
     <div className="flex flex-wrap items-center gap-3"><Btn type="submit" variant="secondary" disabled={busy}>Track enquiry</Btn>
       <button type="button" className="min-h-11 text-sm underline underline-offset-4" disabled={busy} onClick={()=>{clearWebsiteRequest();setError('');}}>Cancel</button></div>
   </form>}
   {!selectedFilter&&<div className="flex min-w-0 items-center justify-between gap-2 border-b border-border">
     <div className="flex min-w-0 flex-wrap gap-x-4 text-sm" role="group" aria-label="Filter follow-ups">
       <button type="button" aria-pressed={filter==='attention'} className="min-h-11 text-slate2 aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:underline underline-offset-4"
         onClick={()=>choose('attention')}>To do{items?' '+attention.length:''}</button>
       <button type="button" aria-pressed={filter==='all'} className="min-h-11 text-slate2 aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:underline underline-offset-4"
         onClick={()=>choose('all')}>Waiting{items?' '+waiting.length:''}</button>
     </div>
     <button type="button" aria-label="Refresh enquiries" title="Refresh" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center" disabled={busy}
       onClick={()=>{setError('');reset();refreshRequests?.();}}><RefreshCw size={16} aria-hidden="true"/></button>
   </div>}
   {error&&<p className="mt-2 text-sm text-coral" role="alert">{error}</p>}
   {loadFailed&&<p className="mt-2 text-sm text-coral" role="alert">Could not refresh matches. Try again before offering a bed.</p>}
   {revisionFailed&&<p className="mt-2 text-sm text-coral" role="alert">Could not verify guest updates. Refresh before replying or booking.</p>}
   {items==null&&!loadFailed&&!error&&<p className="py-3 text-sm text-slate2" role="status">Loading…</p>}
   {items&&visible.length===0&&<p className="py-3 text-sm text-slate2">{filter==='attention'?'No available or expected bed matches yet.':'No waiting enquiries.'}</p>}
   <ul className="divide-y divide-border">
   {visible.slice(0,limit).map(row=>{
     const revision=revisions?.[row.id];
     const description=[row.kind==='shift'?'Room shift':row.stay_type==='short'?'Short stay':null,row.beds+(type[row.room_type]?' '+type[row.room_type]:'')+(row.beds===1?' bed':' beds'),row.target_date?(row.kind==='shift'?'From ':'Joining ')+shortDay(row.target_date):'Joining date not set',
       row.stay_type==='short'&&row.checkout_date?'Checkout '+shortDay(row.checkout_date):null,row.beds>1?(row.split_rooms?'Separate rooms OK':'Same room'):null].filter(Boolean).join(' · ');
     const match=row.match_kind?(isFallbackMatch(row)?fallbackMatchLabel(row,shortDay):row.match_kind==='free'?'Available now':row.match_kind==='notice'||row.match_kind==='short'?((row.match_free_count>0&&row.match_free_count<row.beds)?row.match_free_count+' available now · '+(row.beds-row.match_free_count)+' expected '+shortDay(row.match_available_on):(row.match_kind==='notice'?'Expected vacancy: ':'After short stay: ')+shortDay(row.match_available_on)):'Short stay needs relocation'):null;
     const due=isFollowUpDue(row,today);
     const follow=row.follow_on?(due?(row.follow_on<today?'Follow-up overdue':'Follow-up due today'):'Follow up '+shortDay(row.follow_on)):'';
     const matchType=({alternative:'Alternative',staged:'Staged availability',partial:'Partial match',relocate:'Relocation needed'})[row.match_kind];
     const free=Number(row.match_free_count)||0, byDate=Number(row.match_count)||0, total=Number(row.match_total_count)||byDate;
     const compactMatch=isFallbackMatch(row)?[
       free>0?free+' free':null,
       byDate>free?(byDate-free)+' expected':null,
       total>byDate&&row.match_later_on?(total-byDate)+' expected '+shortDay(row.match_later_on):null,
       total<Number(row.beds)?(Number(row.beds)-total)+' still needed':null,
       row.match_split?'Separate rooms':null,
     ].filter(Boolean).join(' · '):match;
     return <li className="min-w-0 py-3 text-sm" key={row.id}>
       <div className="flex min-w-0 items-center gap-2">
         <p className="min-w-0 flex-1 break-words font-semibold">{row.contact_name}{row.status==='offered'&&<span className="ml-2 text-xs font-normal text-slate2">Offered</span>}</p>
         {revision?<button type="button" className="min-h-11 shrink-0 rounded-lg bg-mist px-2 text-xs font-semibold text-ink" disabled={busy} onClick={()=>{setError('');setEditing(row.id);}}>Review update</button>:
           <button type="button" className={'inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-ink disabled:opacity-50 '+(links[row.id]?'':'bg-mist')} disabled={busy||revisionFailed||!revisions} onClick={()=>prepare(row)}><MessageCircle size={16} aria-hidden="true"/>Reply</button>}
         <button type="button" aria-label={'Details for '+row.contact_name} title="Details" className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-slate2 focus-visible:outline focus-visible:outline-2 disabled:opacity-50" disabled={busy}
           onClick={()=>{setError('');setEditing(row.id);}}><Ellipsis size={20} aria-hidden="true"/></button>
       </div>
       <p className="mt-0.5 break-words text-xs text-slate2">{description}</p>
       {revision?<p className="mt-1 text-xs font-medium text-amber-800">Guest updated requirements{revision.pending_count>1?' · '+revision.pending_count+' updates':''}{due&&<span className="font-medium text-coral"> · {follow}</span>}</p>:match?<p className={'mt-1 break-words text-xs font-medium '+(row.match_kind==='free'?'text-tint':'text-amber-800')}>{compactMatch}{!isFallbackMatch(row)&&row.match_room?' · '+row.match_room:''}{due&&<span className="font-medium text-coral"> · {follow}</span>}</p>:<p className="mt-1 text-xs text-slate2">{row.stay_type==='short'?'Check full stay dates manually':'No exact match yet'}{follow&&<span className={due?'font-medium text-coral':''}> · {follow}</span>}</p>}
       {!revision&&row.nonac_alternative&&<p className="mt-1 text-xs text-amber-800">Non-AC alternative · Guest confirmation needed</p>}
       <ActionSheet open={editing===row.id} title={row.contact_name} subtitle={description} onClose={()=>{if(!busy)setEditing(null);}}>
         {error&&<p role="alert" className="text-sm text-coral">{error}</p>}
         {revision?<div className="space-y-3 text-sm">
           <p className="font-semibold">Guest updated their requirements</p>
           <p className="text-xs text-slate2">Received {new Date(revision.submitted_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST{revision.pending_count>1?' · '+revision.pending_count+' updates':''}</p>
           <div className="rounded-xl border border-border p-3"><p className="text-xs text-slate2">Current</p><p className="break-words">{row.contact_name} · {revisionDescription(revisionPayload(row))}</p></div>
           <div className="rounded-xl border border-border bg-mist p-3"><p className="text-xs text-slate2">Latest requested</p><p className="break-words font-semibold">{revision.requested.contact_name} · {revisionDescription(revision.requested)}</p></div>
           {revision.linked_booking?<p className="text-xs text-amber-800">A booking is linked. Review that booking separately; applying changes here is disabled.</p>:row.status==='offered'?<p className="text-xs text-amber-800">The existing offer remains recorded. Applying this update changes only the enquiry requirements.</p>:<p className="text-xs text-slate2">Applying the update recalculates availability. No message or booking is created.</p>}
           <div className="flex flex-wrap gap-2"><Btn type="button" variant="secondary" disabled={busy||revision.linked_booking||revisionFailed} onClick={()=>review(row,revision,'apply')}>Apply update</Btn><button type="button" className="min-h-11 px-2 text-sm font-medium underline" disabled={busy||revisionFailed} onClick={()=>review(row,revision,'keep')}>Keep current</button></div>
         </div>:<>
           {match&&<p className="text-sm font-medium text-ink">{matchType?matchType+' · ':''}{match}{row.match_property?' · '+row.match_property:''}{row.match_room?' · '+row.match_room:''}</p>}
           {row.stay_type==='short'&&<p className="text-xs text-slate2">Check the entire interval before confirming. Short-stay enquiries do not reserve beds or collect payment.</p>}
           {row.nonac_alternative&&<div className="rounded-xl border border-border p-3 text-xs">
             <p className="font-semibold">Non-AC alternative · {row.nonac_alternative.property_name}</p>
             <p>{row.nonac_alternative.count} bed(s), {row.nonac_alternative.free_count} available now. Other vacancies are subject to checkout. Ask the guest before booking; keep their AC request unchanged. If they join non-AC, save an AC room-shift follow-up for the actual stay. No later shift is guaranteed.</p>
           </div>}
           {row.kind==='enquiry'&&row.stay_type!=='short'&&row.room_type==='ac'&&row.beds===1&&<button type="button" className="min-h-11 w-full rounded-xl border border-border px-3 text-left text-sm font-semibold disabled:opacity-50" disabled={busy||revisionFailed||!revisions} onClick={()=>retainAcShift(row)}>Guest joined non-AC · keep AC shift request</button>}
           {follow&&<p className="text-xs text-slate2">{follow}</p>}
           {onBook&&canBookEnquiry(row)&&<button type="button" className="min-h-11 w-full rounded-xl bg-mist px-3 text-left font-semibold text-ink disabled:opacity-50" disabled={busy||revisionFailed||!revisions} onClick={()=>book(row)}>{row.match_kind==='free'?'Book bed':'Check booking options'}</button>}
           {editing===row.id&&revisions&&!revisionFailed&&<FollowUpEditor row={row} busy={busy} save={changes=>update(row.id,changes)} remove={()=>remove(row.id)} close={()=>setEditing(null)}/>}
         </>}
       </ActionSheet>
     </li>
   })}
   </ul>
   {visible.some(row=>row.match_kind==='notice'||row.match_kind==='short'||isFallbackMatch(row))&&<p className="pb-2 text-xs text-slate2">Expected beds need checkout; short-stay beds may require relocation.</p>}
   {limit<visible.length&&<button className="min-h-11 text-sm underline" type="button" onClick={()=>setLimit(n=>n+8)}>Show more</button>}
 </section>;
}
