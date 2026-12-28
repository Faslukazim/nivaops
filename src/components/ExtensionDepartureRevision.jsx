import {useRef,useState} from 'react';
import {supabase} from '../lib/supabase';
import {dateInIndia} from '../utils/receiptDate';
import {fmt} from './ui';

export function ExtensionDepartureRevision({projection:p,onSaved}){
 const today=dateInIndia(), [day,setDay]=useState(today<p.ends?today:''),[apply,setApply]=useState(p.approvedCredit>0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pending=useRef(null),sending=useRef(false);
 if(p.posted||!p.hasReceiptHistory||p.refunded>0||!p.starts||!p.ends||today<=p.starts)return null;
 const days=day?Math.round((Date.parse(day)-Date.parse(p.starts))/86400000):0;
 const gross=days>0&&day<p.ends&&day<=today?Math.round((p.pricingDailyPaise!=null?p.pricingDailyPaise*days:p.pricingMonthlyPaise*days/30)/100)*100:null;
 const decided=p.state!=='provisional', credit=decided&&apply&&p.depositHeld<=gross?p.depositHeld:0;
 async function save(e){
  e.preventDefault();if(sending.current)return;setError('');
  const fields=Object.fromEntries(new FormData(e.currentTarget));
  try{
   if(gross==null||!fields.physical||!fields.reason?.trim()||(decided&&!fields.confirm))throw Error('Confirm the actual departure, new charge and deposit choice.');
   const request={billId:p.billId,stayId:p.stayId,orgId:p.orgId,id:crypto.randomUUID(),departure:day,expectedRevision:p.revision,expectedGross:gross,credit,physicalDepartureConfirmed:true,confirmRevisedDecision:decided,reason:fields.reason.trim()};
   const signature=JSON.stringify({...request,id:null});
   if(pending.current?.signature!==signature)pending.current={signature,request};
   if(!window.confirm('Review the earlier actual departure and revised charge. No payment, refund or checkout will be recorded yet.'))return;
   sending.current=true;setBusy(true);
   const {data,error}=await supabase.rpc('stayb_revise_extension_departure',{request:pending.current.request});
   if(error||data?.billId!==p.billId||data?.stayId!==p.stayId||!data.revision)throw Error('Date revision not confirmed. Review the balance and actual departure.');
   onSaved();
  }catch(err){setError(err.message)}
  finally{sending.current=false;setBusy(false)}
 }
 return <details className="mt-2">
  <summary className="cursor-pointer font-semibold text-tint">Resident left earlier than agreed</summary>
  <p className="py-2 text-xs text-slate2">Review the shorter stay, while keeping all verified receipts and the original date history.</p>
  <form onSubmit={save}>
   <fieldset disabled={busy} className="grid gap-3 py-3">
    <input aria-label="Actual earlier departure" type="date" value={day} max={today<p.ends?today:p.ends} min={p.starts} onChange={e=>setDay(e.target.value)} required/>
    {gross!=null&&<p>New stay charge: {fmt(gross/100)} · {days} nights</p>}
    {decided&&p.depositHeld>0&&gross!=null&&p.depositHeld<=gross&&<label><input type="checkbox" checked={apply} onChange={e=>setApply(e.target.checked)}/> Approve {fmt(p.depositHeld/100)} deposit credit</label>}
    {gross!=null&&decided&&<p>{gross-credit-p.received<0?'Refund review':'Remaining due'}: {fmt(Math.abs(gross-credit-p.received)/100)}</p>}
    <label><input name="physical" type="checkbox" required/> The resident physically left on this earlier date.</label>
    {decided&&<label><input name="confirm" type="checkbox" required/> Confirm the revised extension decision and credit.</label>}
    <input name="reason" aria-label="Departure revision reason" placeholder="Reason for the revision" required maxLength={500}/>
    {error&&<p role="alert">{error}</p>}
    <button className="min-h-11 rounded-xl bg-tint text-white">{busy?'Saving…':'Review revised date'}</button>
   </fieldset>
  </form>
 </details>;
}
