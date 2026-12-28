import {useRef,useState} from 'react';
import {supabase} from '../lib/supabase';
import {dateInIndia} from '../utils/receiptDate';
import {prepareEarlyReceiptPayload,prepareVerifiedRefundPayload} from '../utils/earlyReceipt.mjs';
import {ExtensionReceiptCorrections} from './ExtensionReceiptCorrections';

const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n/100);
export function ExtensionDecision({projection:p,onSaved}){
  const [action,setAction]=useState('receipt');
  const [adjust,setAdjust]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const attempt=useRef(null);
  const sending=useRef(false);
  const credit=action==='extension'&&adjust?p.depositHeld:0;
  const balance=action==='renewal'?p.renewalBalance:p.extensionBalance-credit;
  const receipt=action==='receipt';
  const today=dateInIndia();
  async function post(){
    if(sending.current||!window.confirm(p.state==='extension'?
      'Confirm the resident physically left on the agreed departure date. Close the stay using existing receipts and the approved credit?':
      'Confirm renewal and remove the departure notice? Only existing verified receipts will be used.'))return;
    sending.current=true;setBusy(true);setError('');
    try{
      const result=await supabase.rpc('stayb_post_extension',{p_bill:p.billId,p_revision:p.revision,p_confirmed:true});
      if(result.error||result.data!==p.billId)throw Error('Check the departure date, current balance and open accounting period before retrying.');
      onSaved();
    }catch(err){setError(err.message)}
    finally{sending.current=false;setBusy(false)}
  }
  if(p.posted)return <p>Settlement recorded</p>;
  async function recordRefund(e){
    e.preventDefault();
    if(sending.current)return;
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    setError('');
    try{
      const request=prepareVerifiedRefundPayload({...fields,projection:p,owner:true,attemptId:crypto.randomUUID(),confirmed:true,today});
      const signature=JSON.stringify({...request,id:null});
      if(attempt.current?.signature!==signature)attempt.current={signature,request};
      if(!window.confirm('Confirm that '+money(request.amount)+' has ALREADY been returned on '+request.date+'. This only records the refund; it will not send money.'))return;
      sending.current=true;setBusy(true);
      const {data,error}=await supabase.rpc('stayb_record_extension_refund',{request:attempt.current.request});
      if(error||data?.billId!==p.billId||data?.stayId!==p.stayId||!data.revision)throw Error('Review recorded refund history before retrying.');
      onSaved();
    }catch(err){setError(err.message||'Refresh and review the refund.')}
    finally{sending.current=false;setBusy(false)}
  }
  if(p.refund>0)return <details className="mt-2">
    <summary className="cursor-pointer font-semibold text-tint">Record actual refund ({money(p.refund)} remaining)</summary>
    <p className="py-2 text-xs text-slate2">Only use after the money has been returned. This does not send money or change the held deposit.</p>
    <form onSubmit={recordRefund}>
      <fieldset disabled={busy} className="grid gap-3 py-3 [&_input]:min-h-11 [&_select]:min-h-11">
        <input name="amount" aria-label="Returned in rupees" inputMode="decimal" defaultValue={(p.refund/100).toFixed(2)} required/>
        <input name="date" aria-label="Actual refund date" type="date" max={today} defaultValue={today} required/>
        <select aria-label="Refund method" name="method"><option value="upi">UPI</option><option value="cash">Cash</option><option value="bank">Bank</option></select>
        <input name="reference" aria-label="Refund reference" placeholder="Refund transaction reference (UPI / bank)" maxLength={100}/>
        <input name="reason" aria-label="Refund reason" placeholder="Reason and verification note" required maxLength={500}/>
        {error&&<p role="alert">{error}</p>}
        <button className="min-h-11 rounded-xl bg-tint text-white">{busy?'Saving…':'Review and record money already returned'}</button>
      </fieldset>
    </form>
  </details>;
  if(p.signedBalance===0)return <div>
    <button type="button" disabled={busy} className="min-h-11 text-tint" onClick={post}>{p.state==='extension'?'Confirm physical checkout':'Complete renewal'}</button>
    {error&&<p role="alert">{error}</p>}
  </div>;
  async function submit(e){
    e.preventDefault();
    if(sending.current)return;
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    setError('');
    try{
      const request=receipt?prepareEarlyReceiptPayload({...fields,projection:p,orgId:p.orgId,owner:true,
        attemptId:crypto.randomUUID(),confirmed:true,today}):{
          billId:p.billId,revision:p.revision,confirmed:true,reason:fields.reason.trim(),outcome:action,credit,balance
        };
      const signature=JSON.stringify({...request,id:null});
      if(attempt.current?.signature!==signature)attempt.current={signature,request};
      if(!window.confirm(receipt?'Record the verified '+money(request.amount)+' receipt for '+request.date+'?':
        'Confirm '+action+' with '+money(credit)+' deposit credit and '+money(Math.abs(balance))+(balance<0?' refund due':' remaining')+'? This locks the decision. No payment or checkout will be made.'))return;
      sending.current=true;setBusy(true);
      const {data,error}=await supabase.rpc(receipt?'stayb_record_extension_early_receipt':'stayb_decide_extension',{request:attempt.current.request});
      if(error||data?.billId!==p.billId||data?.stayId!==p.stayId||!data.revision)throw Error('Review the saved balance and payment history before retrying.');
      onSaved();
    }catch(err){setError(err.message||'Refresh and check the balance.')}
    finally{sending.current=false;setBusy(false)}
  }
  return <><details className="mt-2">
    <summary className="cursor-pointer font-semibold text-tint">Review payment or decide balance</summary>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="grid gap-3 py-3 [&_input]:min-h-11 [&_select]:min-h-11">
        <select aria-label="Payment action" value={action} onChange={e=>{setAction(e.target.value);setAdjust(false);setError('')}}>
          <option value="receipt">Record verified receipt</option>
          {p.state==='provisional'&&p.hasReceiptHistory&&<><option value="extension">Confirm extension</option><option value="renewal">Confirm renewal</option></>}
        </select>
        {receipt?<><input name="amount" aria-label="Received in rupees" inputMode="decimal" placeholder="Amount received (₹)" required/>
          <input name="date" aria-label="Receipt date" type="date" max={today} defaultValue={today} required/>
          <select aria-label="Method" name="method"><option value="upi">UPI</option><option value="cash">Cash</option><option value="bank">Bank</option></select>
          <input name="reference" aria-label="Payment reference" placeholder="Payment reference" maxLength={100}/>
        </>:<>
          {action==='extension'&&p.depositHeld>0&&p.depositHeld<=p.extensionGross&&<label><input type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/> Apply {money(p.depositHeld)} deposit once</label>}
          <p>{money(Math.abs(balance))} {balance<0?'refund due':'remaining'}</p>
        </>}
        <input name="reason" aria-label="Reason" placeholder="Reason for this entry" required maxLength={500}/>
        {error&&<p role="alert">{error}</p>}
        <button className="min-h-11 rounded-xl bg-tint text-white">{busy?'Saving…':'Review and confirm'}</button>
      </fieldset>
    </form>
  </details><ExtensionReceiptCorrections projection={p} onSaved={onSaved}/></>;
}
