import {useEffect,useRef,useState} from 'react';
import {dateInIndia} from '../utils/receiptDate';
import {supabase} from '../lib/supabase';
import {fmt} from './ui';

const field='mt-1 min-h-11 w-full rounded-xl border border-border bg-white px-3 py-2 text-base';
const initial=()=>({bill:'',amount:'',paidOn:dateInIndia(),method:'',reference:'',reason:'',confirmed:false,sourceConfirmed:false,sourceEvidence:''});
export default function GoodwillRefundPanel({tenant,onChanged,onActive}){
 const [model,setModel]=useState(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[form,setForm]=useState(initial);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[voidForm,setVoidForm]=useState(null);
 const request=useRef(null),voidRequest=useRef(null),running=useRef(false);
 const today=dateInIndia(),minDate=tenant.endDate>'2026-12-01'?tenant.endDate:'2026-12-01';
 useEffect(()=>{let current=true;setModel(null);onActive?.(null);
   supabase.rpc('stayb_goodwill_refund_options',{p_stay:tenant.occupancyId}).then(({data,error})=>{
     if(!current)return;
     if(error){setError(error.message);return;}
     const next=data||{bills:[],history:[]};setModel(next);onActive?.(next.history.some(r=>!r.voided_at));
   }).catch(e=>{if(current)setError(e.message||'Could not verify rent receipts');});
   return()=>{current=false;};
 },[tenant.occupancyId,refresh,onActive]);
 const bill=model?.bills.find(b=>b.id===form.bill);
 const amount=Number(form.amount),ref=form.reference.trim(),reason=form.reason.trim();
 const valid=Boolean(bill&&/^\d+(?:\.\d{1,2})?$/.test(form.amount)&&amount>0&&amount<=Number(bill.remaining)&&
   form.paidOn>=minDate&&form.paidOn<=today&&form.method&&ref.length>=3&&reason.length>=5&&form.confirmed&&(!bill.requires_source_confirmation||(form.sourceConfirmed&&form.sourceEvidence.trim().length>=12&&form.sourceEvidence.trim()!==ref))&&!busy);
 const update=(key,value)=>setForm(f=>({...f,[key]:value,confirmed:key==='confirmed'?value:false,...(key==='bill'?{sourceConfirmed:false,sourceEvidence:''}:key==='sourceEvidence'?{sourceConfirmed:false}:{})}));
 async function record(){
   if(!valid||running.current)return;
   const payload={p_stay:tenant.occupancyId,p_bill:bill.id,p_amount:amount,p_expected_remaining:Number(bill.remaining),p_paid_on:form.paidOn,p_method:form.method,p_reference:ref,p_reason:reason,p_source_confirmed:bill.requires_source_confirmation&&form.sourceConfirmed,p_source_evidence:bill.requires_source_confirmation?form.sourceEvidence.trim():null};
   const key=JSON.stringify(payload);if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};
   running.current=true;setBusy(true);setError('');
   try{const {data,error}=await supabase.rpc('stayb_record_goodwill_refund',{...payload,p_request:request.current.id});if(error)throw error;
     if(!data?.ok)throw new Error('Refund record not confirmed');
     reqReset();setOpen(false);setRefresh(v=>v+1);onChanged?.(data.voided?'Refund recording was previously voided.':'Goodwill rent refund recorded.');
   }catch(e){setError(e.message||'Could not save. Verify existing refund before retrying.');}
   finally{running.current=false;setBusy(false);}
 }
 function reqReset(){request.current=null;setForm(initial());}
 async function voidIncorrect(){
   if(!voidForm?.confirmed||voidForm.reason.trim().length<5||running.current)return;
   const payload={p_refund:voidForm.id,p_reason:voidForm.reason.trim()},key=JSON.stringify(payload);
   if(voidRequest.current?.key!==key)voidRequest.current={key,id:crypto.randomUUID()};
   running.current=true;setBusy(true);setError('');
   try{const {data,error}=await supabase.rpc('stayb_void_goodwill_refund',{...payload,p_request:voidRequest.current.id});if(error)throw error;
     if(!data?.ok)throw new Error('Void not confirmed');voidRequest.current=null;setVoidForm(null);setRefresh(v=>v+1);onChanged?.('Incorrect refund recording voided.');
   }catch(e){setError(e.message||'Could not void the record.');}
   finally{running.current=false;setBusy(false);}
 }
 const history=model?.history||[];
 return <section className="space-y-3 rounded-xl border border-border bg-white p-3">
   <p className="font-semibold text-ink">Goodwill rent refund</p>
   <p className="text-xs text-slate2">Owner-approved exception, separate from deposit refunds. Record only an actual payment already made; this never sends money.</p>
   {error&&<p role="alert" className="text-xs text-coral">{error} <button type="button" className="underline" onClick={()=>{setError('');setRefresh(v=>v+1);}}>Refresh</button></p>}
   {!model&&!error&&<p role="status" className="text-xs text-slate2">Checking paid rent receipts…</p>}
   {history.map(r=><div key={r.id} className="rounded-lg bg-mist p-2 text-xs">
     <p className="font-semibold">{fmt(r.amount,2)} · {r.paid_on} · {r.voided_at?'Voided record':'Recorded'}</p>
     <p>{r.bill_month} rent · {r.method} · {r.reference}</p><p className="text-slate2">{r.reason}</p>{r.source_verification&&<p>Original receipt verified by owner: {r.source_verification}</p>}
     {r.voided_at?<p>Void reason: {r.void_reason}</p>:<button type="button" disabled={busy} className="min-h-11 text-coral font-semibold" onClick={()=>setVoidForm({id:r.id,reason:'',confirmed:false})}>Void incorrect recording</button>}
   </div>)}
   {voidForm&&<div className="space-y-2 rounded-lg border border-coral/30 p-3">
     <p className="font-semibold">Void only if this was an incorrect recording</p>
     <p className="text-xs text-slate2">This removes an erroneous record from reported cash and rent. It does not recover money. Do not void an actual payment unless correcting a proven recording error.</p>
     <label className="block">Reason<input className={field} maxLength={500} value={voidForm.reason} onChange={e=>setVoidForm(v=>({...v,reason:e.target.value,confirmed:false}))}/></label>
     <label className="flex gap-2"><input type="checkbox" checked={voidForm.confirmed} onChange={e=>setVoidForm(v=>({...v,confirmed:e.target.checked}))}/>I confirm this recording was incorrect.</label>
     <div className="flex gap-2"><button type="button" disabled={busy} className="min-h-11 underline" onClick={()=>setVoidForm(null)}>Cancel</button><button type="button" disabled={busy||!voidForm.confirmed||voidForm.reason.trim().length<5} className="min-h-11 rounded-lg bg-coral px-3 text-white disabled:opacity-40" onClick={voidIncorrect}>Void record</button></div>
   </div>}
   {model&&!model.bills.some(b=>Number(b.remaining)>0)&&<p className="text-xs text-slate2">No verified refundable paid rent remains. Review receipts before recording a goodwill refund.</p>}
   {model?.bills.some(b=>Number(b.remaining)>0)&&!open&&<button type="button" disabled={busy} className="min-h-11 rounded-lg border border-border px-3 font-semibold" onClick={()=>setOpen(true)}>Record paid goodwill refund</button>}
   {open&&model&&<div className="space-y-2">
     <label className="block">Paid rent bill<select className={field} value={form.bill} onChange={e=>update('bill',e.target.value)}>
       <option value="">Select paid bill</option>{model.bills.filter(b=>Number(b.remaining)>0).map(b=><option key={b.id} value={b.id}>{b.month} · {b.requires_source_confirmation?'Verify original receipt':'Eligible'} {fmt(b.remaining,2)}</option>)}
     </select></label>
     {bill&&<p className="text-xs">{bill.requires_source_confirmation?'Conditional rent cap':'Verified rent cap'} {fmt(bill.cap,2)} · Prior goodwill refunds {fmt(bill.refunded,2)} · Remaining {fmt(bill.remaining,2)}</p>}
     {bill?.requires_source_confirmation&&<div className="space-y-2 rounded-lg border border-border p-2">
       <p className="text-xs">The original bill shows paid on {dateInIndia(new Date(bill.paid_at))}, but has no receipt method. Verify the original receipt or historical payment evidence before proceeding. This will not change the receipt or record any new incoming money.</p>
       <label className="block">Original payment evidence / historical verification<textarea className={field} rows="2" maxLength={500} value={form.sourceEvidence} onChange={e=>update('sourceEvidence',e.target.value)} placeholder="Original date and method/reference if available, or what record you checked"/></label>
       <label className="flex gap-2"><input type="checkbox" checked={form.sourceConfirmed} onChange={e=>update('sourceConfirmed',e.target.checked)}/>I checked the original receipt and confirm this rent was actually collected.</label>
     </div>}
     <label className="block">Actual goodwill amount (₹)<input type="number" min=".01" step=".01" max={bill?.remaining} className={field} value={form.amount} onChange={e=>update('amount',e.target.value)}/></label>
     <label className="block">Date actually paid<input type="date" min={minDate} max={today} className={field} value={form.paidOn} onChange={e=>update('paidOn',e.target.value)}/></label>
     <label className="block">Method<select className={field} value={form.method} onChange={e=>update('method',e.target.value)}><option value="">Select method</option>{['UPI','Cash','Bank transfer','Other'].map(m=><option key={m}>{m}</option>)}</select></label>
     <label className="block">Actual outgoing transaction reference / cash acknowledgement<input className={field} maxLength={100} value={form.reference} onChange={e=>update('reference',e.target.value)}/></label>
     <label className="block">Approval reason<textarea className={field} rows="2" maxLength={500} value={form.reason} onChange={e=>update('reason',e.target.value)}/></label>
     <label className="flex gap-2"><input type="checkbox" checked={form.confirmed} onChange={e=>update('confirmed',e.target.checked)}/>I approved this exception and verified the actual payment. This is rent only, not the refundable deposit.</label>
     <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className="min-h-11 underline" onClick={()=>{setOpen(false);reqReset();}}>Cancel</button><button type="button" disabled={!valid} className="min-h-11 rounded-lg bg-ink px-3 text-white disabled:opacity-40" onClick={record}>{busy?'Saving…':`Record ${fmt(amount||0,2)} paid`}</button></div>
     <p className="text-xs text-slate2">Reduces rent income and cash in the refund payment month. The original receipt and deposit status stay unchanged.</p>
   </div>}
 </section>;
}
