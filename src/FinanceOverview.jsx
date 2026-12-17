import {useEffect,useState} from 'react';
import {ChevronRight, Eye, EyeOff, RefreshCw} from 'lucide-react';
import {Card,fmt} from './components/ui';
import {supabase} from './lib/supabase';
import {periodTotals} from './utils/periodTotals';
import {financeForecast} from './utils/financeForecast';
import {billsForMonth,earlierUnpaid,kolkataToday,unpaidTotal} from './utils/upcomingBills';

export default function FinanceOverview({company,canViewBills,onOpen}) {
  const [visible,show]=useState(false);
  const [result,setResult]=useState(null);
  const [revision,reload]=useState(0);
  const [today,setToday]=useState(kolkataToday);
  const month=today.slice(0,7);
  const title=new Date(today+'T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'});
  useEffect(()=>{
    const refresh=()=>{ setToday(kolkataToday()); reload(n=>n+1); };
    window.addEventListener('focus',refresh);
    const timer=setInterval(()=>setToday(kolkataToday()),60000);
    return ()=>{window.removeEventListener('focus',refresh);clearInterval(timer);};
  },[]);
  useEffect(()=>{
    let current=true;
    setResult(null);
    const [year,m]=month.split('-').map(Number);
    const end=new Date(Date.UTC(year,m,1)).toISOString().slice(0,10);
    Promise.all([
      supabase.rpc('finance_period',{company,period:month}),
      canViewBills ? supabase.from('upcoming_bills')
        .select('*,upcoming_bill_payments(due_on,paid_on,amount)')
        .eq('organization_id',company).lt('first_due',end).lt('upcoming_bill_payments.due_on',end) : null
    ]).then(([report,bills])=>{
      if(current)setResult({month,report:report.data,bills:bills?.data});
    }).catch(()=>{if(current)setResult({month});});
    return ()=>{current=false;};
  },[company,canViewBills,today,month,revision]);
  const refresh=()=>reload(n=>n+1);
  if(!result || result.month!==month)return <p role="status" className="p-5">Checking this month’s figures…</p>;
  if(!result.report)return <Card className="p-5">Couldn’t load this month. <button onClick={refresh}>Retry</button></Card>;
  const t=periodTotals(result.report,[],true);
  const f=financeForecast(t,today,result.report.accruals);
  const pending=result.bills && [...earlierUnpaid(result.bills,month),...billsForMonth(result.bills,month).filter(b=>!b.payment)];
  const estimates=t.operating.filter(e=>e.estimated).reduce((n,e)=>n+e.amount,0);
  const money=n=>visible?fmt(n,2):'₹ •••••';
  const cards=[
    ['Expected operating profit',f.expected,'pl','Projected income less operating costs, before loan payments.',
      money(t.field('outstanding'))+' still to collect · included in income'],
    ['Actual cash flow',t.net,'cash','Money received minus payments made so far, including payments for earlier months.',
      money(t.inflow)+' in · '+money(t.outflow)+' out'],
    ...(canViewBills?[['Pending payments',pending?unpaidTotal(pending):null,'upcoming','Unpaid bills due through month-end, including earlier balances. Estimates are excluded.',
      pending?pending.length+' open bills · '+money(unpaidTotal(pending.filter(b=>b.due<today)))+' overdue':'Couldn’t load bills. Refresh to retry.']]:[])
  ];
  return <div className="grid gap-3">
    <div className="flex items-center justify-between gap-2 px-1">
      <div><h2 className="font-display text-xl font-semibold">{title}</h2><p className="text-xs text-slate2">All properties · as of {today}</p></div>
      <div className="flex items-center gap-1">
        <button aria-label="Refresh overview" className="p-3" onClick={refresh}><RefreshCw size={16}/></button>
        <button className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-white px-3 text-sm font-semibold" onClick={()=>show(v=>!v)}>
          {visible?<EyeOff size={16}/>:<Eye size={16}/>} {visible?'Hide':'Show'} amounts
        </button>
      </div>
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      {cards.map(([label,value,target,description,detail],i)=>
        <Card key={target} className={i===0?'today-deck lg:col-span-2':''}>
          <button className="block w-full p-4 text-left" onClick={()=>onOpen(target)}>
            <span className="flex items-center justify-between text-sm font-semibold">{label}<ChevronRight size={18}/></span>
            <span className={'my-1 block break-words font-display text-3xl font-bold tabular-nums '+(visible&&value<0?'text-coral':'text-ink')}>{value===null?'Unavailable':money(value)}</span>
            <span className="block text-sm text-slate2">{description}</span>
            <span className="mt-3 block text-xs font-semibold">{detail}</span>
          </button>
          {i===0 && <div className="mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-border py-4">
            <div>
              <h3 className="text-sm font-semibold">Expected profit after EMI</h3>
              <p className="mt-1 text-xs text-slate2">Operating profit less {money(f.emi)} in monthly loan payments</p>
            </div>
            <strong className={'break-words font-display text-3xl tabular-nums '+(visible&&f.afterEmi<0?'text-coral':'text-ink')}>{money(f.afterEmi)}</strong>
          </div>}
          {i===0 && <details className="mx-4 border-t border-border py-3 text-sm">
            <summary className="cursor-pointer font-semibold">How we estimate profit</summary>
            <div className="mt-3 grid gap-2">
              {[['Income including unpaid rent',t.earned],['Operating costs',-t.running],['Expected spending over '+f.left+' more days',-f.extra],['Operating profit',f.expected],['Full EMI including principal',-f.emi],['Profit after EMI',f.afterEmi]].map(([name,n])=>
                <div className="flex justify-between gap-3" key={name}><span>{name}</span><strong>{money(n)}</strong></div>)}
              <p className="text-xs text-slate2">The after-EMI forecast includes scheduled instalments even before payment. Cash flow changes when you pay. Costs already include {money(estimates)} in estimates. We use the daily average of {money(f.spent)} spent so far on breakfast, gas, coconut, fish and cleaning to project the remaining days. Unrecorded bills, new admissions and future deductions can change the result.</p>
            </div>
          </details>}
        </Card>)}
    </div>
  </div>;
}
