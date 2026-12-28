import {useRef,useState} from 'react';
import {supabase} from '../lib/supabase';
import {dateInIndia} from '../utils/receiptDate';

function payload({projection:p,row,fields,attemptId,today}){
 const input=String(fields.amount).trim();
 if(!/^\d+(?:\.\d{1,2})?$/.test(input))throw Error('Enter the correct amount received.');
 const [whole,fraction='']=input.split('.');
 const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 const date=fields.date,method=fields.method,reference=(fields.reference||'').trim(),reason=(fields.reason||'').trim();
 if(!Number.isSafeInteger(amount)||amount<0||!date||date>today||!['upi','cash','bank'].includes(method)||!reason||reason.length>500||reference.length>100||!fields.incorrect||(amount===0&&!fields.noMoney))
  throw Error('Verify the original mistake, actual amount, date and reason.');
 return {billId:p.billId,stayId:p.stayId,orgId:p.orgId,receiptId:row.id,id:attemptId,amount,date,method,reference,reason,incorrectEntryConfirmed:true,noMoneyReceivedConfirmed:amount===0,expectedRevision:p.revision,expectedAmount:row.amount};
}

export function ExtensionReceiptCorrections({projection:p,onSaved}){
 const [state,setState]=useState(null),[selected,setSelected]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef(null),sending=useRef(false);
 async function open(){
  setError('');setBusy(true);
  try{
   const {data,error}=await supabase.rpc('stayb_extension_receipt_history',{p_bill:p.billId});
   if(error||!Array.isArray(data))throw Error('Could not verify receipt history. Refresh and try again.');
   setState(data);setSelected(data[0]?.id??null);
  }catch(err){setError(err.message)}
  finally{setBusy(false)}
 }
 async function save(e){
  e.preventDefault();if(sending.current)return;
  const row=state?.find(x=>x.id===selected);
  setError('');
  try{
   if(!row)throw Error('Select the incorrect receipt.');
   const request=payload({projection:p,row,fields:Object.fromEntries(new FormData(e.currentTarget)),attemptId:crypto.randomUUID(),today:dateInIndia()});
   const signature=JSON.stringify({...request,id:null});
   if(pending.current?.signature!==signature)pending.current={signature,request};
   if(!window.confirm('Correct inaccurate receipt evidence? This retains the original audit history and does not refund, send or collect money.'))return;
   sending.current=true;setBusy(true);
   const {data,error}=await supabase.rpc('stayb_correct_extension_receipt',{request:pending.current.request});
   if(error||data?.billId!==p.billId||data?.stayId!==p.stayId||!data.revision)throw Error('Correction not confirmed. Check receipt history, open accounting period and account allocation.');
   onSaved();
  }catch(err){setError(err.message||'Refresh and review.')}
  finally{sending.current=false;setBusy(false)}
 }
 const row=state?.find(x=>x.id===selected);
 if(p.state!=='provisional'||p.posted||!p.hasReceiptHistory)return null;
 return <details className="mt-2" onToggle={e=>{if(e.currentTarget.open&&!state&&!busy)open()}}>
  <summary className="cursor-pointer font-semibold text-tint">Correct inaccurate receipt</summary>
  <p className="py-2 text-xs text-slate2">Only for a mistaken entry. If money was actually returned, use the refund workflow instead.</p>
  {!state&&<button type="button" disabled={busy} onClick={open}>{busy?'Loading…':'Load verified history'}</button>}
  {state&&!state.length&&<p>No verified receipts found.</p>}
  {row&&<form key={row.id} onSubmit={save}>
   <fieldset disabled={busy} className="grid gap-3 py-3 [&_input]:min-h-11 [&_select]:min-h-11">
    <select aria-label="Receipt to correct" value={selected} onChange={e=>setSelected(e.target.value)}>{state.map(r=><option key={r.id} value={r.id}>{r.date} · ₹{(r.amount/100).toFixed(2)} · {r.method}</option>)}</select>
    <input name="amount" aria-label="Correct amount in rupees" inputMode="decimal" defaultValue={(row.amount/100).toFixed(2)} required/>
    <input name="date" aria-label="Correct receipt date" type="date" max={dateInIndia()} defaultValue={row.date} required/>
    <select name="method" aria-label="Correct payment method" defaultValue={row.method}><option value="upi">UPI</option><option value="cash">Cash</option><option value="bank">Bank</option></select>
    <input name="reference" aria-label="Correct receipt reference" defaultValue={row.reference||''} maxLength={100}/>
    <input name="reason" aria-label="Correction reason" placeholder="What was incorrectly entered?" maxLength={500} required/>
    <label className="text-sm"><input name="incorrect" type="checkbox" required/> I verified this is an inaccurate entry, not a real refund.</label>
    <label className="text-sm"><input name="noMoney" type="checkbox"/> If correcting to ₹0, no money was actually received.</label>
    {row.corrected&&<p className="text-xs text-slate2">Previous corrections: {row.history?.length??0}; original evidence is retained.</p>}
    <button className="min-h-11 rounded-xl bg-tint text-white">{busy?'Saving…':'Review correction'}</button>
   </fieldset>
  </form>}
  {error&&<p role="alert" className="text-sm">{error}</p>}
 </details>;
}
