import {useEffect,useRef,useState} from 'react';
import {dateInIndia} from '../utils/receiptDate';
import {currentCoverage,renewalBefore,renewalOnOrAfter,rentCycleBridge,verifiedCycleBill} from '../utils/rentCycleReview';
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
export function historicalRentBridge(coverage,oldDay,newDay,rent){
 if(!coverage||!Number.isInteger(Number(oldDay))||Number(oldDay)<1||Number(oldDay)>30)return null;
 const d=new Date(coverage.start+'T00:00:00Z');if(!Number.isFinite(d.getTime()))return null;
 const prior=renewalOnOrAfter(coverage.start,oldDay)===coverage.start?coverage.start:renewalBefore(coverage.start,oldDay);
 const result=rentCycleBridge({start:prior,oldDay,newDay,rent});
 return result?.end===coverage.start?result:null;
}
const methodOptions=['UPI','Cash','Bank transfer','Other'];
const fieldClass='mt-1 block w-full rounded-lg border border-border bg-white p-2';
export default function RentCycleReview({tenant,onApplied}){
 const today=dateInIndia(),oldDay=Number(tenant.rentDueDay);
 const [open,setOpen]=useState(false), [mode,setMode]=useState('already'), [day,setDay]=useState('1'), [start,setStart]=useState(()=>renewalOnOrAfter(today,oldDay));
 const [rows,setRows]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const [note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false);
 const [extraDecision,setExtraDecision]=useState(''),[extraAmount,setExtraAmount]=useState(''),[extraDate,setExtraDate]=useState(''),[extraMethod,setExtraMethod]=useState(''),[extraRef,setExtraRef]=useState('');
 const req=useRef(null),running=useRef(false);
 useEffect(()=>{if(!open)return;let mounted=true;setRows(null);fetchTenantPaymentHistory(tenant.id).then(r=>{if(mounted)setRows(r);}).catch(()=>{if(mounted)setRows(false);});return()=>{mounted=false;};},[open,tenant.id,retry]);
 const coverage=currentCoverage(today,day), changed=Number(day)!==oldDay, bill=verifiedCycleBill(rows,tenant.occupancyId,today,tenant.monthlyRent);
 const bridge=rentCycleBridge({start,oldDay,newDay:day,rent:tenant.monthlyRent});
 const historical=historicalRentBridge(coverage,oldDay,day,tenant.monthlyRent);
 const receiptPaidDate=bill&&Number.isFinite(Date.parse(bill.paid_at))?dateInIndia(new Date(bill.paid_at)):'';
 const actual=Number(extraAmount);
 const needsReceipt=extraDecision==='received';
 const rentReceiptOnly=bill&&Number(bill.amount_collected)+Number(bill.partial_total||0)===Number(tenant.monthlyRent);
 const validExtra=historical?.nights===0?extraDecision==='not_required':needsReceipt?rentReceiptOnly&&Number.isFinite(actual)&&actual>0&&actual<=Number(tenant.monthlyRent)&&Math.abs(actual*100-Math.round(actual*100))<0.00001&&extraDate>='2026-12-01'&&extraDate<=today&&methodOptions.includes(extraMethod):['not_required','already_recorded'].includes(extraDecision);
 const cleanEvidence=verifiedReceiptEvidence(bill,coverage,note);
 useEffect(()=>{setExtraDecision('');setExtraAmount('');setExtraDate('');setExtraMethod('');setExtraRef('');},[mode,day,bill?.id,bill?.paid_at,historical?.amount]);
 function chooseExtra(decision){
  setExtraDecision(decision);setConfirmed(false);
  if(decision==='received'){setExtraAmount(String(historical?.amount??''));setExtraDate(receiptPaidDate);setExtraMethod(methodOptions.includes(bill?.receipt_method)?bill.receipt_method:'');setExtraRef('');}
  else{setExtraAmount('');setExtraDate('');setExtraMethod('');setExtraRef('');}
 }
 const ready=mode==='already'&&changed&&coverage&&bill&&cleanEvidence.length>=10&&cleanEvidence.length<=500&&historical&&validExtra&&confirmed&&!saving&&!tenant.noticeEndDate&&tenant.joinDate?.slice(0,7)!==today.slice(0,7);
 useEffect(()=>setConfirmed(false),[mode,day,note,bill?.id,bill?.paid_at,bill?.amount_collected,bill?.receipt_method,bill?.receipt_reference,extraDecision,extraAmount,extraDate,extraMethod,extraRef]);
 async function apply(){
  if(!ready||running.current)return;
  const payload={p_stay:tenant.occupancyId,p_bill:bill.id,p_old_day:oldDay,p_new_day:Number(day),p_coverage_start:coverage.start,p_coverage_end:coverage.end,p_paid_at:bill.paid_at,p_evidence:cleanEvidence,p_decision:extraDecision,p_extra_amount:needsReceipt?actual:0,p_extra_date:needsReceipt?extraDate:null,p_extra_method:needsReceipt?extraMethod:null,p_extra_reference:needsReceipt?(extraRef.trim()||null):null,p_note:note.trim()||null};
  const key=JSON.stringify(payload);if(req.current?.key!==key)req.current={key,id:crypto.randomUUID()};running.current=true;setSaving(true);setError('');
  try{const {data,error}=await supabase.rpc('stayb_settle_verified_rent_cycle',{...payload,p_request:req.current.id});if(error)throw error;if(!data?.ok)throw new Error('Correction not confirmed');onApplied?.(tenant,Number(day),data);}
  catch(e){setError(e.message||'Could not verify correction. No new receipt was recorded.');}
  finally{running.current=false;setSaving(false);}
 }
 return <details className="rounded-xl border border-border bg-mist p-3 text-sm" onToggle={e=>setOpen(e.currentTarget.open)}>
 <summary className="cursor-pointer font-semibold">Change rent date</summary>
 {open&&<div className="mt-3 space-y-3">
 <p className="text-xs text-slate2">Currently due on day {oldDay}.</p>
 <label className="block">New rent day<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="number" min="1" max="30" value={day} onChange={e=>setDay(e.target.value)}/></label>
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
 {historical&&<div className="space-y-3 rounded-lg border border-border bg-white p-3">
 <div>
 <p className="font-semibold">Rent-cycle adjustment</p>
 <p className="text-xs text-slate2">{historical.nights===0?'Same due date in this month':`${displayDate(historical.start)} – ${displayDate(coveredThrough(historical.end))} · ${historical.nights} nights`}</p>
 <p className="mt-1 font-semibold">Calculated difference {fmt(historical.amount)}</p>
 <p className="text-xs text-slate2">Monthly rent ÷ 30 × nights. Record only the amount actually received.</p>
 </div>
 <fieldset className="space-y-2"><legend className="font-semibold">Was the difference collected?</legend>
 {historical.nights>0&&<><label className="flex gap-2"><input type="radio" checked={extraDecision==='received'} onChange={()=>chooseExtra('received')}/>Yes, record extra payment</label>
 <label className="flex gap-2"><input type="radio" checked={extraDecision==='already_recorded'} onChange={()=>chooseExtra('already_recorded')}/>Already recorded separately</label></>}
 <label className="flex gap-2"><input type="radio" checked={extraDecision==='not_required'} onChange={()=>chooseExtra('not_required')}/>No additional payment required</label>
 </fieldset>
 {needsReceipt&&<>
 {!rentReceiptOnly&&<p role="alert" className="text-amber">This recorded receipt is not exactly the monthly rent. Review it before adding another payment.</p>}
 <label className="block">Actual extra amount (₹)<input type="number" inputMode="decimal" min="0.01" max={tenant.monthlyRent} step="0.01" className={fieldClass} value={extraAmount} onChange={e=>setExtraAmount(e.target.value)}/></label>
 {Number.isFinite(actual)&&actual>0&&actual!==historical.amount&&<p className="text-xs text-slate2">Actual amount differs from quote; your confirmation records the actual amount.</p>}
 <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
 <label className="block">Received on<input type="date" min="2026-12-01" max={today} className={fieldClass} value={extraDate} onChange={e=>setExtraDate(e.target.value)}/></label>
 <label className="block">Payment method<select className={fieldClass} value={extraMethod} onChange={e=>setExtraMethod(e.target.value)}><option value="">Select method</option>{methodOptions.map(m=><option key={m}>{m}</option>)}</select></label>
 </div>
 <label className="block text-xs">Payment reference (optional)<input className={fieldClass} maxLength="120" value={extraRef} onChange={e=>setExtraRef(e.target.value)} placeholder="Actual transaction reference"/></label>
 <div className="space-y-1 border-t border-border pt-2 text-sm tabular-nums"><div className="flex justify-between"><span>Monthly rent already recorded</span><span>{fmt(Number(bill.amount_collected)+Number(bill.partial_total||0))}</span></div><div className="flex justify-between"><span>Extra to record</span><span>{fmt(Number.isFinite(actual)&&actual>0?actual:0)}</span></div><div className="flex justify-between font-semibold"><span>Total received</span><span>{fmt(Number(bill.amount_collected)+Number(bill.partial_total||0)+(Number.isFinite(actual)&&actual>0?actual:0))}</span></div></div>
 </>}
 </div>}
 <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm the recorded rent covers the dates shown{needsReceipt?' and the extra payment was received as entered.':extraDecision==='already_recorded'?' and the difference was already accounted for.':extraDecision==='not_required'?' and no extra payment is required.':'.'}</label>
 <details className="text-xs"><summary className="cursor-pointer">Add a note (optional)</summary><textarea aria-label="Optional audit note" className="mt-1 w-full rounded-lg border border-border bg-white p-2" maxLength="180" rows="2" value={note} onChange={e=>setNote(e.target.value)} placeholder="Any additional verified details"/></details>
 </>}
 <p className="text-xs text-slate2">The existing rent receipt stays unchanged. Only a confirmed extra payment creates a separate income receipt. Other unsaved edits will be discarded.</p>
 <button type="button" disabled={!ready} onClick={apply} className="min-h-11 w-full rounded-xl bg-ink px-3 font-semibold text-white disabled:opacity-40">{saving?'Saving…':needsReceipt?'Save rent date & receipt':'Change rent date'}</button>
 {error&&<p role="alert" className="text-coral">{error}</p>}
 </>}
 {mode==='fromNow'&&<>
 <label className="block">Old renewal boundary<input className="mt-1 block w-full rounded-lg border border-border bg-white p-2" type="date" min={today} value={start} onChange={e=>setStart(e.target.value)}/></label>
 {bridge&&start>=today?<div className="rounded-lg bg-white p-3"><p>{bridge.start} → {bridge.end} · {bridge.nights} nights</p><p className="font-bold">Bridge quote {fmt(bridge.amount)}</p><p className="text-xs">Monthly rent ÷ 30 × nights. {bridge.sameMonth?'Same-month separate charge needs review. ':''}No amount, receipt or due date is changed by this quote.</p></div>:<p>Choose a different new day and a valid old renewal date.</p>}
 </>}
 </div>}
 </details>;
}
