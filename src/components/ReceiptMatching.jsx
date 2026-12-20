import {useRef,useState} from 'react';
import {Btn,Card,fmt} from './ui';
import {supabase} from '../lib/supabase';
import {dateInIndia} from '../utils/receiptDate';
import {parseBankCsv,reconcileDay,csvTemplate} from '../utils/rentReceiptMatching';

const field='w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-ink';
function refLabel(s){
  return s?'Ref ending '+s.slice(-6):'No reference';
}
export default function ReceiptMatching({organizationId}){
 const today=dateInIndia(),start=new Date(today+'T12:00:00Z');
 start.setUTCDate(start.getUTCDate()-31);
 const [day,setDay]=useState(today),[revision,setRevision]=useState(0),[result,setResult]=useState(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[shown,setShown]=useState(25);
 const inFlight=useRef(false);
 const [files,setFiles]=useState([]);
 const clear=()=>{setResult(null);setError('');setShown(25);};
 async function compare(e){
   e.preventDefault();
   if(inFlight.current)return;
   clear();
   if(!files.length){setError('Choose at least one bank or UPI CSV for this date.');return;}
   if(files.length>5||files.some(f=>f.size>2_000_000)){
     setError('Use up to 5 CSVs, 2 MB each. Export just the date you need.');return;
   }
   inFlight.current=true;setBusy(true);
   try{
     const statements=await Promise.all(files.map(async(f,i)=>{
       try{return parseBankCsv(await f.text());}catch(err){throw new Error('CSV '+(i+1)+': '+err.message);}
     }));
     if(!statements.some(s=>s.dates.includes(day))){
       setError('No rows in these CSVs use the selected date. Check the date or export a new file.');return;
     }
     const {data,error:loadErr}=await supabase.rpc('finance_rent_receipts_day',{company:organizationId,receipt_day:day});
     if(loadErr||!Array.isArray(data))throw new Error('Couldn’t read NivaOps rent receipts. Check Finance access and try again.');
     if(data.length>500)throw new Error('Too many receipts for one comparison. Review Collections instead.');
     const result=reconcileDay({day,files:statements,receipts:data});
     setResult({...result,files:statements.length,invalid:statements.reduce((n,x)=>n+x.invalid,0),day});
   }catch(err){setError(err.message??'Couldn’t compare these files.');}
   finally{inFlight.current=false;setBusy(false);}
 }
 return <Card className="space-y-4 p-4">
   <div>
     <h3 className="font-semibold text-ink">Match rent receipts</h3>
     <p className="mt-1 text-sm text-slate2">Compare one day’s bank or UPI credits with recorded rent for all properties. Cash, bank debits and non-rent income are not matched here.</p>
   </div>
   <form onSubmit={compare} className="space-y-3">
     <label className="block text-sm">Receipt date (IST)
       <input required type="date" className={field} min={start.toISOString().slice(0,10)} max={today} value={day} disabled={busy}
         onChange={e=>{setDay(e.target.value);clear();}}/>
     </label>
     <label className="block text-sm">Bank or UPI CSV
       <input key={revision} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" multiple className={field} disabled={busy} onChange={e=>{setFiles([...e.target.files]);clear();}}/>
     </label>
     <p className="text-xs text-slate2">Use Date, Credit and Reference (or UTR). Pick only the accounts used for rent. Files stay in this browser tab. Comparing does not mark anything paid.</p>
     <a className="text-sm underline text-ink" download="rent-credit-template.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(csvTemplate)}>Download CSV template</a>
     <div className="flex flex-wrap items-center gap-3">
       <Btn type="submit" disabled={busy||!day}>{busy?'Comparing…':'Compare'}</Btn>
       {files.length>0&&<button type="button" className="text-sm underline" disabled={busy}
         onClick={()=>{setFiles([]);setRevision(k=>k+1);clear();}}>Clear files</button>}
     </div>
   </form>
   {error&&<p role="alert" className="text-sm text-coral">{error}</p>}
   {result&&<div className="space-y-3" aria-live="polite">
     <p className="text-sm"><strong>{result.matched.length} exact matches</strong> · {result.recorded.length} NivaOps receipts · {result.bank.length} CSV credits</p>
     <p className="text-xs text-slate2">Exact means the selected date, reference and amount agree once on each side. This comparison covers only the {result.files} {result.files===1?'file':'files'} selected.</p>
     {result.invalid>0&&<p role="alert" className="text-sm text-due-ink">{result.invalid} CSV {result.invalid===1?'row was':'rows were'} unreadable. Check the export before relying on these results.</p>}
     <h4 className="font-semibold text-ink">Needs review · {result.review.length}</h4>
     {!result.review.length&&<p className="text-sm text-slate2">{result.bank.length||result.recorded.length?'No exceptions in the rows compared.':'No bank credits or digital rent receipts for this date.'}</p>}
     <ul className="divide-y divide-border">{result.review.slice(0,shown).map(({side,row,reason})=><li key={side+row.key} className="flex items-start justify-between gap-3 py-2 text-sm">
       <div className="min-w-0"><p className="break-words font-medium text-ink">{side==='bank'?row.label:(row.tenant||'Rent receipt')+' · '+row.property}</p>
         <p className="text-slate2">{reason} · {refLabel(row.reference)}</p></div>
       <span className="shrink-0 tabular-nums">{row.amount==null?'—':fmt(row.amount/100,2)}</span>
     </li>)}</ul>
     {shown<result.review.length&&<button type="button" className="text-sm underline" onClick={()=>setShown(n=>n+25)}>Show more</button>}
     {result.matched.length>0&&<details><summary className="cursor-pointer text-sm">Show exact matches</summary>
       <ul className="divide-y divide-border">{result.matched.slice(0,shown).map(({receipt,bank})=><li key={receipt.key} className="flex justify-between gap-3 py-2 text-sm">
         <span className="min-w-0 break-words">{receipt.tenant||'Rent receipt'} · {receipt.property}<br/>{bank.label} · {refLabel(receipt.reference)}</span>
         <span className="shrink-0 tabular-nums">{fmt(receipt.amount/100,2)}</span></li>)}</ul>
       {shown<result.matched.length&&<button type="button" className="text-sm underline" onClick={()=>setShown(n=>n+25)}>Show more</button>}
     </details>}
   </div>}
 </Card>;
}
