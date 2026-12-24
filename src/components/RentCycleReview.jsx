import {useEffect,useRef,useState} from 'react';
import {dateInIndia} from '../utils/receiptDate';
import {currentCoverage,renewalOnOrAfter,rentCycleBridge,verifiedCycleBill} from '../utils/rentCycleReview';
import {fetchTenantPaymentHistory} from '../services/paymentService';
import {supabase} from '../lib/supabase';
const fmt=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(n));
export default function RentCycleReview({tenant,onApplied}){
 const today=dateInIndia(),oldDay=Number(tenant.rentDueDay);
 const [open,setOpen]=useState(false), [mode,setMode]=useState(''), [day,setDay]=useState('1'), [start,setStart]=useState(()=>renewalOnOrAfter(today,oldDay));
 const [rows,setRows]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const [evidence,setEvidence]=useState(''),[confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false);
 const req=useRef(null),running=useRef(false);
 useEffect(()=>{if(!open)return;let mounted=true;setRows(null);fetchTenantPaymentHistory(tenant.id).then(r=>{if(mounted)setRows(r);}).catch(()=>{if(mounted)setRows(false);});return()=>{mounted=false;};},[open,tenant.id,retry]);
 const coverage=currentCoverage(today,day), changed=Number(day)!==oldDay, bill=verifiedCycleBill(rows,tenant.occupancyId,today,tenant.monthlyRent);
 const bridge=rentCycleBridge({start,oldDay,newDay:day,rent:tenant.monthlyRent});
 const cleanEvidence=evidence.trim();
 const ready=mode==='already'&&changed&&coverage&&bill&&cleanEvidence.length>=10&&cleanEvidence.length<=500&&confirmed&&!saving&&!tenant.noticeEndDate&&tenant.joinDate?.slice(0,7)!==today.slice(0,7);
 useEffect(()=>setConfirmed(false),[mode,day,evidence,bill?.id,bill?.paid_at]);
 async function apply(){
  if(!ready||running.current||!window.confirm('Apply the verified rent-cycle change only? No cash, rent receipt or existing bill will change. The tenant form will close; unsaved details will be discarded.'))return;
  const payload={p_stay:tenant.occupancyId,p_bill:bill.id,p_old_day:oldDay,p_new_day:Number(day),p_coverage_start:coverage.start,p_coverage_end:coverage.end,p_paid_at:bill.paid_at,p_evidence:cleanEvidence};
  const key=JSON.stringify(payload);if(req.current?.key!==key)req.current={key,id:crypto.randomUUID()};running.current=true;setSaving(true);setError('');
  try{const {data,error}=await supabase.rpc('stayb_correct_verified_rent_cycle',{...payload,p_request:req.current.id});if(error)throw error;if(!data?.ok)throw new Error('Correction not confirmed');onApplied?.(tenant,Number(day));}
  catch(e){setError(e.message||'Could not verify correction. No new receipt was recorded.');}
  finally{running.current=false;setSaving(false);}
 }
 return <details className="rounded-xl border border-border bg-mist p-3 text-sm" onToggle={e=>setOpen(e.currentTarget.open)}>
 <summary className="cursor-pointer font-semibold">Review change to rent cycle</summary>
 {open&&<div className="mt-3 space-y-3">
 <p className="text-xs text-slate2">Current due day {oldDay}. A new day alone does not prove payment or close the current bill. Verify the correct scenario before making a correction.</p>
 <label className="block">New rent day (1–28)<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="number" min="1" max="28" value={day} onChange={e=>setDay(e.target.value)}/></label>
 <fieldset className="space-y-2"><legend className="font-semibold">Which scenario?</legend>
 <label className="flex gap-2"><input type="radio" checked={mode==='already'} onChange={()=>setMode('already')}/>Already adjusted and payment verified</label>
 <label className="flex gap-2"><input type="radio" checked={mode==='fromNow'} onChange={()=>setMode('fromNow')}/>Change from now · bridge quote</label>
 </fieldset>
 {mode==='already'&&<>
 <p className="text-xs">Existing current paid receipt must cover the verified period. No new receipt is created.</p>
 {coverage&&changed&&<p>Confirm coverage: {coverage.start} to {coverage.end} (checkout/next due excluded).</p>}
 {rows===null?<p role="status">Checking rent history…</p>:rows===false?<p role="alert">Could not verify bills. <button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>:bill?<p>Recorded current paid receipt: {fmt(Number(bill.amount_collected)+Number(bill.partial_total||0))} · {bill.receipt_method} · {bill.paid_at.slice(0,10)}.</p>:<p role="alert" className="text-amber">No eligible current paid receipt, or a future bill already exists. Reconcile verified payment coverage first. Existing bill stays unchanged.</p>}
 <label className="block">Verified receipt and coverage evidence<textarea className="mt-1 w-full rounded-lg border border-border bg-white p-2" maxLength="500" rows="2" value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Actual transaction reference, payment date and verified coverage"/></label>
 <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I verified the existing receipt and the actual coverage dates.</label>
 <button type="button" disabled={!ready} onClick={apply} className="min-h-11 w-full rounded-xl bg-ink px-3 font-semibold text-white disabled:opacity-40">{saving?'Verifying…':'Apply verified correction'}</button>
 {error&&<p role="alert" className="text-coral">{error}</p>}
 </>}
 {mode==='fromNow'&&<>
 <label className="block">Old renewal boundary<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="date" min={today} value={start} onChange={e=>setStart(e.target.value)}/></label>
 {bridge&&start>=today?<div className="rounded-lg bg-white p-3"><p>{bridge.start} → {bridge.end} · {bridge.nights} nights</p><p className="font-bold">Bridge quote {fmt(bridge.amount)}</p><p className="text-xs">Monthly rent ÷ 30 × nights. {bridge.sameMonth?'Same-month separate charge needs review. ':''}No amount, receipt or due date is changed by this quote.</p></div>:<p>Choose a different new day and a valid old renewal date.</p>}
 </>}
 </div>}
 </details>;
}
