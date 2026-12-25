import {useEffect,useRef,useState} from 'react';
import {dateInIndia} from '../utils/receiptDate';
import {currentCoverage,renewalOnOrAfter,rentCycleBridge,verifiedCycleBill} from '../utils/rentCycleReview';
import {fetchTenantPaymentHistory} from '../services/paymentService';
import {supabase} from '../lib/supabase';
const fmt=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(n));

const displayDate = value => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(value));
const coveredThrough = end => new Date(Date.parse(end+'T00:00:00Z')-86400000).toISOString().slice(0,10);
export function verifiedReceiptEvidence(bill,coverage,note=''){
 if(!bill||!coverage||!Number.isFinite(Date.parse(bill.paid_at))) return '';
 const paidDate=dateInIndia(new Date(bill.paid_at));
 const amount=Number(bill.amount_collected)+Number(bill.partial_total||0);
 const method=String(bill.receipt_method||'').trim();
 if(!method||!Number.isFinite(amount)||amount<=0)return '';
 const ref=String(bill.receipt_reference||'').trim().slice(0,100);
 const base='Recorded receipt: INR '+amount+'; '+method.slice(0,40)+'; paid '+paidDate+
  (ref?'; reference '+ref:'')+'; owner confirmed actual coverage '+coverage.start+' to '+coveredThrough(coverage.end)+' inclusive.';
 const extra=String(note||'').trim();
 return base+(extra? ' Note: '+extra.slice(0,Math.max(0,500-base.length-7)):'');
}
export default function RentCycleReview({tenant,onApplied}){
 const today=dateInIndia(),oldDay=Number(tenant.rentDueDay);
 const [open,setOpen]=useState(false), [mode,setMode]=useState('already'), [day,setDay]=useState('1'), [start,setStart]=useState(()=>renewalOnOrAfter(today,oldDay));
 const [rows,setRows]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const [note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false);
 const req=useRef(null),running=useRef(false);
 useEffect(()=>{if(!open)return;let mounted=true;setRows(null);fetchTenantPaymentHistory(tenant.id).then(r=>{if(mounted)setRows(r);}).catch(()=>{if(mounted)setRows(false);});return()=>{mounted=false;};},[open,tenant.id,retry]);
 const coverage=currentCoverage(today,day), changed=Number(day)!==oldDay, bill=verifiedCycleBill(rows,tenant.occupancyId,today,tenant.monthlyRent);
 const bridge=rentCycleBridge({start,oldDay,newDay:day,rent:tenant.monthlyRent});
 const cleanEvidence=verifiedReceiptEvidence(bill,coverage,note);
 const ready=mode==='already'&&changed&&coverage&&bill&&cleanEvidence.length>=10&&cleanEvidence.length<=500&&confirmed&&!saving&&!tenant.noticeEndDate&&tenant.joinDate?.slice(0,7)!==today.slice(0,7);
 useEffect(()=>setConfirmed(false),[mode,day,note,bill?.id,bill?.paid_at,bill?.amount_collected,bill?.receipt_method,bill?.receipt_reference]);
 async function apply(){
  if(!ready||running.current)return;
  const payload={p_stay:tenant.occupancyId,p_bill:bill.id,p_old_day:oldDay,p_new_day:Number(day),p_coverage_start:coverage.start,p_coverage_end:coverage.end,p_paid_at:bill.paid_at,p_evidence:cleanEvidence};
  const key=JSON.stringify(payload);if(req.current?.key!==key)req.current={key,id:crypto.randomUUID()};running.current=true;setSaving(true);setError('');
  try{const {data,error}=await supabase.rpc('stayb_correct_verified_rent_cycle',{...payload,p_request:req.current.id});if(error)throw error;if(!data?.ok)throw new Error('Correction not confirmed');onApplied?.(tenant,Number(day));}
  catch(e){setError(e.message||'Could not verify correction. No new receipt was recorded.');}
  finally{running.current=false;setSaving(false);}
 }
 return <details className="rounded-xl border border-border bg-mist p-3 text-sm" onToggle={e=>setOpen(e.currentTarget.open)}>
 <summary className="cursor-pointer font-semibold">Change rent date</summary>
 {open&&<div className="mt-3 space-y-3">
 <p className="text-xs text-slate2">Currently due on day {oldDay}.</p>
 <label className="block">New rent day<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="number" min="1" max="28" value={day} onChange={e=>setDay(e.target.value)}/></label>
 <fieldset className="space-y-2"><legend className="font-semibold">Payment status</legend>
 <label className="flex gap-2"><input type="radio" checked={mode==='already'} onChange={()=>setMode('already')}/>Already paid for new cycle</label>
 <label className="flex gap-2"><input type="radio" checked={mode==='fromNow'} onChange={()=>setMode('fromNow')}/>Plan a future change</label>
 </fieldset>
 {mode==='already'&&<>
 {coverage&&changed&&<div className="rounded-lg bg-white p-3 space-y-1">
 <p className="font-semibold">Next rent due: {displayDate(coverage.end)}</p>
 <p className="text-xs text-slate2">Coverage: {displayDate(coverage.start)} – {displayDate(coveredThrough(coverage.end))}</p>
 </div>}
 {rows===null?<p role="status">Checking payment…</p>:rows===false?<p role="alert">Could not check payment. <button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>:bill?<div className="rounded-lg border border-border bg-white p-3">
 <p className="font-semibold">{fmt(Number(bill.amount_collected)+Number(bill.partial_total||0))} received</p>
 <p className="text-xs text-slate2">{bill.receipt_method} · {displayDate(bill.paid_at)}</p>
 {bill.receipt_reference&&<p className="text-xs break-all">Ref: {bill.receipt_reference}</p>}
 </div>:<div role="alert" className="text-amber space-y-1"><p>{Array.isArray(rows)&&rows.some(row=>row.occupancy_id===tenant.occupancyId&&row.month>today.slice(0,7))?'A future bill exists. Review it first.':'Record the full current rent payment first.'}</p><button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Refresh receipt</button></div>}
 {bill&&coverage&&changed&&<>
 <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm this receipt covers the dates shown above.</label>
 <details className="text-xs"><summary className="cursor-pointer">Add a note (optional)</summary><textarea aria-label="Optional audit note" className="mt-1 w-full rounded-lg border border-border bg-white p-2" maxLength="180" rows="2" value={note} onChange={e=>setNote(e.target.value)} placeholder="Any additional verified details"/></details>
 </>}
 <p className="text-xs text-slate2">Only the rent date changes. Payments stay unchanged; other unsaved edits will be discarded.</p>
 <button type="button" disabled={!ready} onClick={apply} className="min-h-11 w-full rounded-xl bg-ink px-3 font-semibold text-white disabled:opacity-40">{saving?'Saving…':'Change rent date'}</button>
 {error&&<p role="alert" className="text-coral">{error}</p>}
 </>}
 {mode==='fromNow'&&<>
 <label className="block">Old renewal boundary<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="date" min={today} value={start} onChange={e=>setStart(e.target.value)}/></label>
 {bridge&&start>=today?<div className="rounded-lg bg-white p-3"><p>{bridge.start} → {bridge.end} · {bridge.nights} nights</p><p className="font-bold">Bridge quote {fmt(bridge.amount)}</p><p className="text-xs">Monthly rent ÷ 30 × nights. {bridge.sameMonth?'Same-month separate charge needs review. ':''}No amount, receipt or due date is changed by this quote.</p></div>:<p>Choose a different new day and a valid old renewal date.</p>}
 </>}
 </div>}
 </details>;
}
