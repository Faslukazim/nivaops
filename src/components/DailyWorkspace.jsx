import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Search,X,ChevronRight,CheckCircle2,AlertTriangle,Clock3,DoorOpen,ReceiptText} from 'lucide-react';
import {Btn,IconBtn,fmt,WhatsAppLink} from './ui';
import {supabase} from '../lib/supabase';
import {attentionBills,billAttentionWindow,kolkataToday} from '../utils/upcomingBills';
import {ensurePaymentRecords,fetchPaymentRecords} from '../services/paymentService';
import {computeRecordStatus,recordDaysOverdue,STATUS} from '../utils/paymentStatus';

export function WorkspaceSearch({tenants,properties,onTenant,onNavigate,onFinance,onAddTenant}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const dialog=useRef(null);
  const trigger=useRef(null);
  useEffect(()=>{
    const shortcut=e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setOpen(true);}};
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  useEffect(()=>{if(open&&dialog.current&&!dialog.current.open)dialog.current.showModal();},[open]);
  const close=()=>{setOpen(false);setQuery('');requestAnimationFrame(()=>trigger.current?.focus());};
  const run=fn=>{close();fn();};
  const q=query.trim().toLowerCase();
  const matches=q?tenants.filter(t=>[t.name,t.phone,t.roomNumber,'Room '+t.roomNumber,properties.find(p=>p.id===t.propertyId)?.name].join(' ').toLowerCase().includes(q)).slice(0,15):[];
  const actions=[['Add tenant',onAddTenant],['Record rent',()=>onFinance('rent','check')],['Add expense',()=>onFinance('expenses','add')],['Check bed availability',()=>onNavigate('rooms')],['Upcoming bills',()=>onFinance('upcoming')],['Monthly accounts',()=>onFinance('pl')]];
  return <><button ref={trigger} type="button" onClick={()=>setOpen(true)} aria-label="Search tenants, rooms and actions" className="inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-full bg-ink/[0.05] text-sm text-slate2 transition-colors hover:bg-ink/[0.09] hover:text-ink sm:w-auto sm:px-4"><Search className="h-[18px] w-[18px]"/><span className="hidden sm:inline">Search</span><kbd className="hidden rounded border border-border bg-white px-1.5 py-0.5 text-xs lg:block">Ctrl / ⌘ K</kbd></button>{open&&createPortal(<dialog ref={dialog} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===dialog.current)close();}} aria-label="Search workspace" className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40"><div className="flex items-center gap-2 border-b border-border p-3"><Search className="h-5 w-5 text-slate2"/><input autoFocus type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Search" placeholder="Name, phone, room or action" className="min-h-11 min-w-0 flex-1 bg-transparent text-base"/><IconBtn title="Close search" onClick={close}><X className="h-5 w-5"/></IconBtn></div><div className="max-h-[60dvh] overflow-y-auto p-2">{matches.map(t=><button key={t.id} onClick={()=>run(()=>onTenant(t.id))} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-mist"><span><span className="block text-sm font-semibold">{t.name}</span><span className="text-xs text-slate2">{properties.find(p=>p.id===t.propertyId)?.name} · Room {t.roomNumber}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate2"/></button>)}{actions.filter(([label])=>!q||label.toLowerCase().includes(q)).map(([label,fn])=><button key={label} onClick={()=>run(fn)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-sm hover:bg-mist">{label}<ChevronRight className="h-4 w-4 text-slate2"/></button>)}{q&&!matches.length&&!actions.some(([label])=>label.toLowerCase().includes(q))&&<p className="p-4 text-sm text-slate2">No matches. Try another name or room.</p>}</div></dialog>,document.body)}</>;
}

export function DailyAttention({properties,tenants,active,revision,onFinance,onRooms,upiId,onTenant}) {
  const [state,setState]=useState(null);
  const [retry,setRetry]=useState(0);
  const today=kolkataToday(),ym=today.slice(0,7);
  const ids=properties.map(p=>p.id).join(','),org=properties[0]?.organization_id;
  useEffect(()=>{
    if(!active||!ids)return;
    let current=true;
    const load=async()=>{
      const groups=await Promise.all(ids.split(',').map(async id=>{await ensurePaymentRecords(id,ym);return (await fetchPaymentRecords(id,ym)).map(r=>({...r,propertyId:id}));}));
      const window=billAttentionWindow(today);
      const {data,error}=await supabase.from('upcoming_bills').select('*,upcoming_bill_payments(due_on,paid_on,amount)').eq('organization_id',org).lt('first_due',window.end).or('end_before.is.null,end_before.gt.'+window.start).gte('upcoming_bill_payments.due_on',window.start).lt('upcoming_bill_payments.due_on',window.end);
      return {ids,ym,today,records:groups.flat(),bills:error?null:attentionBills(data??[],window)};
    };
    load().then(v=>{if(current)setState(v)}).catch(()=>{if(current)setState({ids,ym,today,error:true})});
    return ()=>{current=false;};
  },[active,ids,org,today,ym,revision,retry]);
  const ready=state?.ids===ids&&state?.ym===ym&&state?.today===today&&!state.error;
  const byId=new Map(tenants.map(t=>[t.id,t]));
  const records=ready?state.records.filter(r=>{const n=byId.get(r.tenantId)?.noticeEndDate;return !(n&&!r.isMoveInMonth&&n<=ym+'-'+String(r.dueDay??1).padStart(2,'0'));}):[];
  const overdue=records.filter(r=>computeRecordStatus(r,ym)===STATUS.OVERDUE),due=records.filter(r=>computeRecordStatus(r,ym)===STATUS.DUE_TODAY);
  const checkout=tenants.filter(t=>t.noticeEndDate&&t.noticeEndDate<=today);
  const bills=ready?state.bills:null;
  const people=n=>`${n} ${n===1?'tenant':'tenants'}`;
  const rows=[
    {label:'Overdue rent',sub:ready?people(overdue.length):'This billing month',count:ready?overdue.length:null,amount:ready?fmt(overdue.reduce((s,r)=>s+r.amount,0)):null,action:()=>onFinance('rent','check'),tone:'text-late bg-late/15',Icon:AlertTriangle},
    {label:'Rent due today',sub:ready?people(due.length):'This billing month',count:ready?due.length:null,amount:ready?fmt(due.reduce((s,r)=>s+r.amount,0)):null,action:()=>onFinance('rent','check'),tone:'text-due-ink bg-due/15',Icon:Clock3},
    {label:'Checkouts to confirm',sub:'Scheduled for today or earlier',count:checkout.length,amount:null,action:onRooms,tone:'text-due-ink bg-due/15',Icon:DoorOpen},
    {label:'Bills due',sub:'Next 7 days or overdue this month',count:bills?.length??null,amount:bills?fmt(bills.reduce((s,b)=>s+Number(b.remaining??b.amount),0)):null,action:()=>onFinance('upcoming'),tone:'text-slate2 bg-ink/[0.06]',Icon:ReceiptText},
  ];
  const lateList=overdue.map(r=>({...r,days:recordDaysOverdue(r,ym)})).sort((a,b)=>b.days-a.days);
  const propName=id=>properties.find(p=>p.id===id)?.name;
  return <>
    <section>
      <h2 className="mb-2.5 mt-2 px-0.5 font-display text-[22px] font-bold tracking-tight text-ink">Needs attention</h2>
      <div className="overflow-hidden rounded-[18px] bg-white shadow-card">
        {state?.error&&<div className="p-3 text-sm text-slate2">Could not load rent tasks. <Btn onClick={()=>setRetry(v=>v+1)}>Retry</Btn></div>}
        {ready&&bills!==null&&rows.every(r=>r.count===0)&&<p className="flex items-center gap-2 px-4 pt-4 text-sm text-leaf"><CheckCircle2 className="h-4 w-4"/>Nothing urgent right now.</p>}
        {rows.map(({label,sub,count,amount,action,tone,Icon},i)=><button key={label} type="button" onClick={action} className="flex min-h-[58px] w-full items-center gap-3 px-4 text-left hover:bg-mist">
          <span className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] ${count?tone:'bg-ink/[0.05] text-slate2'}`}><Icon className="h-[18px] w-[18px]" aria-hidden="true"/></span>
          <span className={`flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 ${i?'border-t border-border':''}`}>
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium text-ink">{label}</span><span className="block text-[13px] text-slate2">{sub}</span></span>
            <span className={`font-display text-[17px] font-semibold tabular-nums ${count?'text-ink':'text-slate2'}`}>{count===null?'—':count>0&&amount?amount:count}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true"/>
          </span>
        </button>)}
      </div>
    </section>
    {lateList.length>0&&<section className="rounded-[18px] bg-white px-4 pb-2 pt-3.5 shadow-card">
      <div className="flex items-center gap-1.5 text-[15px] font-semibold text-late"><AlertTriangle className="h-4 w-4" aria-hidden="true"/>Overdue rent
        <button type="button" onClick={()=>onFinance('rent','check')} className="ml-auto flex min-h-9 items-center gap-1 text-sm font-normal text-slate2 hover:text-ink">{lateList.length>3?`See all ${lateList.length}`:'Open rent'}<ChevronRight className="h-4 w-4" aria-hidden="true"/></button></div>
      {lateList.slice(0,3).map((r,i)=><div key={r.id} className={`flex items-center gap-3 py-2.5 ${i?'border-t border-border':''}`}>
        <button type="button" onClick={()=>onTenant?.(r.tenantId)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-late/15 font-display text-sm font-bold text-late">{r.name.split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase()}</span>
          <span className="min-w-0"><span className="block truncate text-[15px] font-semibold text-ink">{r.name}</span><span className="block truncate text-[13px] text-slate2">{propName(r.propertyId)} · Room {r.roomNumber} · Bed {r.bedNumber}</span><span className="block text-[13px] text-slate2">{fmt(r.amount)} · {r.days} {r.days===1?'day':'days'} late</span></span>
        </button>
        {r.phone&&<WhatsAppLink name={r.name} phone={r.phone} roomNumber={r.roomNumber} bedNumber={r.bedNumber} rent={Math.max(0,r.amount-Number(r.amountCollected||0))} upiId={upiId} organizationId={org} label="Remind" className="shrink-0 min-h-9"/>}
      </div>)}
    </section>}
  </>;
}
