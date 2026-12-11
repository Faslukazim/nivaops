import {useEffect,useState} from 'react';
import {Card,Btn,fmt} from './ui';
import {fetchExpenses,fetchCommonExpenses} from '../services/financeService';
import {dateInIndia} from '../utils/receiptDate';

export default function MonthlyReview({ym,records,expenses,incomeRecs,financeIds,organizationId,includeShared}) {
  const [show,setShow]=useState(false);
  const [comparison,setComparison]=useState(null);
  const [retry,setRetry]=useState(0);
  const [y,m]=ym.split('-').map(Number),prior=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);
  const scope=financeIds.join(',');
  useEffect(()=>{
    if(!show||!scope)return;
    let current=true;
    Promise.all([...scope.split(',').map(id=>fetchExpenses(id,prior)),...(includeShared?[fetchCommonExpenses(organizationId,prior)]:[])]).then(groups=>{if(current)setComparison({prior,scope,rows:[...new Map(groups.flat().filter(e=>includeShared||!e.shared).map(e=>[e.id,e])).values()]});}).catch(()=>{if(current)setComparison({prior,scope,error:true})});
    return ()=>{current=false};
  },[show,scope,prior,organizationId,includeShared,retry]);
  const days=new Map();
  function add(date,field,amount){if(!date||!date.startsWith(ym))return;const row=days.get(date)||{date,inflow:0,outflow:0};row[field]+=Number(amount||0);days.set(date,row);}
  records.filter(r=>r.status==='paid').forEach(r=>{const paid=r.paidAt??r.paid_at;if(paid)add(dateInIndia(new Date(paid)),'inflow',r.amountCollected??r.amount_collected??r.amount);});
  incomeRecs.forEach(r=>add(r.date,'inflow',r.amount));
  [...new Map(expenses.map(e=>[e.id,e])).values()].forEach(e=>add(e.expenseDate,'outflow',e.amount));
  const rows=[...days.values()].sort((a,b)=>b.date.localeCompare(a.date));
  const totals=rows.reduce((a,r)=>({inflow:a.inflow+r.inflow,outflow:a.outflow+r.outflow}),{inflow:0,outflow:0});
  const ready=comparison?.prior===prior&&comparison?.scope===scope;
  const previous=ready&&!comparison.error?comparison.rows.reduce((s,r)=>s+Number(r.amount),0):null;
  const current=totals.outflow;
  return <Card className="overflow-hidden"><div className="flex items-center justify-between gap-2 p-4"><div><h2 className="font-semibold">Monthly review</h2><p className="text-xs text-slate2">Recorded cash movement · not bank balance</p></div><Btn variant="secondary" aria-expanded={show} onClick={()=>setShow(v=>!v)}>{show?'Hide':'Review'}</Btn></div>{show&&<div className="border-t border-border p-3 space-y-4"><div className="grid grid-cols-2 gap-2"><div className="rounded-xl border border-border p-3"><p className="text-xs text-slate2">This month outflow</p><p className="font-semibold tabular-nums">{fmt(current)}</p></div><div className="rounded-xl border border-border p-3"><p className="text-xs text-slate2">Previous full month</p><p className="font-semibold tabular-nums">{previous===null?'—':fmt(previous)}</p>{ready&&comparison.error&&<Btn onClick={()=>setRetry(v=>v+1)}>Retry</Btn>}</div></div><p className="text-xs text-slate2">Current month may be incomplete; comparison is not a spending forecast.</p><div className="overflow-x-auto"><table className="w-full text-sm tabular-nums"><thead className="text-xs text-slate2"><tr><th className="p-2 text-left">Date</th><th className="p-2 text-right">In</th><th className="p-2 text-right">Out</th><th className="p-2 text-right">Net</th></tr></thead><tbody className="divide-y divide-border">{rows.map(r=><tr key={r.date}><td className="p-2 whitespace-nowrap">{r.date.slice(8)}</td><td className="p-2 text-right">{fmt(r.inflow)}</td><td className="p-2 text-right">{fmt(r.outflow)}</td><td className={`p-2 text-right ${r.inflow-r.outflow<0?'text-coral':'text-leaf'}`}>{fmt(r.inflow-r.outflow)}</td></tr>)}</tbody><tfoot className="border-t border-border font-semibold"><tr><td className="p-2">Total</td><td className="p-2 text-right">{fmt(totals.inflow)}</td><td className="p-2 text-right">{fmt(totals.outflow)}</td><td className="p-2 text-right">{fmt(totals.inflow-totals.outflow)}</td></tr></tfoot></table></div><p className="text-xs text-slate2">Includes recorded rent receipts, other income and expense payments only. Review against bank credits and deposit records before closing the month.</p></div>}</Card>;
}
