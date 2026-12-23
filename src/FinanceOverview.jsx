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
  const amountClass=n=>'break-words tabular-nums '+(visible&&n<0?'text-coral':'text-ink');
  const asOf=new Date(today+'T12:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
  const summaryButton=(label,target)=><button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold" onClick={()=>onOpen(target)}>
    <span>{label}</span><ChevronRight size={18} aria-hidden="true"/>
  </button>;
  const amountRow=(label,n)=><div className="flex justify-between gap-3" key={label}><dt className="text-slate2">{label}</dt><dd className={'text-right font-semibold '+amountClass(n)}>{money(n)}</dd></div>;
  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1">
      <div><h2 className="font-display text-xl font-semibold">{title}</h2><p className="text-xs text-slate2">All properties · through {asOf}</p></div>
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Refresh overview" className="min-h-11 p-3" onClick={refresh}><RefreshCw size={16} aria-hidden="true"/></button>
        <button type="button" className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-white px-3 text-sm font-semibold" onClick={()=>show(v=>!v)}>
          {visible?<EyeOff size={16} aria-hidden="true"/>:<Eye size={16} aria-hidden="true"/>} {visible?'Hide':'Show'} amounts
        </button>
      </div>
    </div>
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <Card className="min-w-0 px-4 pb-4 lg:col-span-2">
        {summaryButton('Cash so far','cash')}
        <dl className="grid gap-2 text-sm">
          {amountRow('Money received',t.inflow)}
          {amountRow('Money paid out',t.outflow)}
          <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-border pt-3">
            <dt className="font-semibold">Received minus paid</dt>
            <dd className={'text-right font-display text-xl font-bold '+amountClass(t.net)}>{money(t.net)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-slate2">Includes advances, owner funding, loans, withdrawals and recorded payments. Not a bank balance; reconcile accounts in Cash.</p>
      </Card>
      <Card className="min-w-0 px-4 pb-4">
        {summaryButton('Estimated operating profit','pl')}
        <p className={'font-display text-3xl font-bold '+amountClass(t.profit)}>{money(t.profit)}</p>
        <p className="mt-1 text-xs text-slate2">Full-month operating P&amp;L based on billed income and recorded or estimated costs. Not cash in hand.</p>
        {t.financingInterest>0&&<p className="mt-2 text-xs text-slate2">Recorded loan interest separately: {money(t.financingInterest)}.</p>}
        <details className="mt-3 border-t border-border pt-3 text-sm">
          <summary className="min-h-8 cursor-pointer font-semibold">Estimates and forecast</summary>
          <dl className="grid gap-2">
            {amountRow('Billed income after adjustments',t.earned)}
            {amountRow('Still to collect',t.field('outstanding'))}
            {amountRow('Operating costs',t.running)}
            {amountRow('Estimated costs already included',estimates)}
            {amountRow('Extra spending projected',f.extra)}
            {amountRow('Operating profit forecast',f.expected)}
          </dl>
          <p className="mt-2 text-xs text-slate2">The forecast adds spending projected for the remaining {f.left} days.</p>
        </details>
      </Card>
      {canViewBills && <Card className="min-w-0 px-4 pb-4">
        {summaryButton('Still to pay','upcoming')}
        <p className={'font-display text-3xl font-bold '+amountClass(0)}>{pending?money(unpaidTotal(pending)):'Unavailable'}</p>
        {pending?<><p className="mt-1 text-xs text-slate2">Unpaid bills due by month-end, including earlier balances. Estimates aren’t included.</p>
          <p className="mt-2 text-xs font-semibold">{pending.length} open bills · {money(unpaidTotal(pending.filter(b=>b.due<today)))} overdue</p></>
          :<p className="mt-1 text-xs text-slate2">Couldn’t load bills. Refresh to retry.</p>}
      </Card>}
    </div>
  </div>;
}
