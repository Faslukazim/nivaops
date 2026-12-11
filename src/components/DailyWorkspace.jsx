import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Search,X,ChevronRight,CheckCircle2} from 'lucide-react';
import {Card,Btn,IconBtn,fmt} from './ui';
import {supabase} from '../lib/supabase';
import {billsForMonth,kolkataToday} from '../utils/upcomingBills';
import {ensurePaymentRecords,fetchPaymentRecords} from '../services/paymentService';
import {computeRecordStatus,STATUS} from '../utils/paymentStatus';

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
  return <><button ref={trigger} type="button" onClick={()=>setOpen(true)} className="mb-4 flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-white px-3 text-left text-sm text-slate2 hover:bg-mist"><Search className="h-4 w-4"/><span className="flex-1">Search tenants, rooms and actions</span><kbd className="hidden rounded border border-border px-1.5 py-0.5 text-xs sm:block">Ctrl / ⌘ K</kbd></button>{open&&createPortal(<dialog ref={dialog} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===dialog.current)close();}} aria-label="Search workspace" className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40"><div className="flex items-center gap-2 border-b border-border p-3"><Search className="h-5 w-5 text-slate2"/><input autoFocus type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Search" placeholder="Name, phone, room or action" className="min-h-11 min-w-0 flex-1 bg-transparent text-base"/><IconBtn title="Close search" onClick={close}><X className="h-5 w-5"/></IconBtn></div><div className="max-h-[60dvh] overflow-y-auto p-2">{matches.map(t=><button key={t.id} onClick={()=>run(()=>onTenant(t.id))} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-mist"><span><span className="block text-sm font-semibold">{t.name}</span><span className="text-xs text-slate2">{properties.find(p=>p.id===t.propertyId)?.name} · Room {t.roomNumber}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate2"/></button>)}{actions.filter(([label])=>!q||label.toLowerCase().includes(q)).map(([label,fn])=><button key={label} onClick={()=>run(fn)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-sm hover:bg-mist">{label}<ChevronRight className="h-4 w-4 text-slate2"/></button>)}{q&&!matches.length&&!actions.some(([label])=>label.toLowerCase().includes(q))&&<p className="p-4 text-sm text-slate2">No matches. Try another name or room.</p>}</div></dialog>,document.body)}</>;
}

export function DailyAttention({properties,tenants,active,revision,onFinance,onRooms}) {
  const [state,setState]=useState(null);
  const [retry,setRetry]=useState(0);
  const today=kolkataToday(),ym=today.slice(0,7);
  const ids=properties.map(p=>p.id).join(','),org=properties[0]?.organization_id;
  useEffect(()=>{
    if(!active||!ids)return;
    let current=true;
    const load=async()=>{
      const groups=await Promise.all(ids.split(',').map(async id=>{await ensurePaymentRecords(id,ym);return fetchPaymentRecords(id,ym);}));
      const [y,m]=ym.split('-').map(Number),end=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
      const {data,error}=await supabase.from('upcoming_bills').select('*,upcoming_bill_payments(due_on,paid_on,amount)').eq('organization_id',org).lt('first_due',end).or('end_before.is.null,end_before.gt.'+ym+'-01').gte('upcoming_bill_payments.due_on',ym+'-01').lt('upcoming_bill_payments.due_on',end);
      return {ids,ym,records:groups.flat(),bills:error?null:billsForMonth(data??[],ym).filter(b=>!b.payment)};
    };
    load().then(v=>{if(current)setState(v)}).catch(()=>{if(current)setState({ids,ym,error:true})});
    return ()=>{current=false;};
  },[active,ids,org,ym,revision,retry]);
  const ready=state?.ids===ids&&state?.ym===ym&&!state.error;
  const byId=new Map(tenants.map(t=>[t.id,t]));
  const records=ready?state.records.filter(r=>{const n=byId.get(r.tenantId)?.noticeEndDate;return !(n&&!r.isMoveInMonth&&n<=ym+'-'+String(r.dueDay??1).padStart(2,'0'));}):[];
  const overdue=records.filter(r=>computeRecordStatus(r,ym)===STATUS.OVERDUE),due=records.filter(r=>computeRecordStatus(r,ym)===STATUS.DUE_TODAY);
  const checkout=tenants.filter(t=>t.noticeEndDate&&t.noticeEndDate<=today);
  const near=new Date(today+'T00:00:00Z');near.setUTCDate(near.getUTCDate()+7);
  const bills=ready&&state.bills!==null?state.bills.filter(b=>b.due<=near.toISOString().slice(0,10)):null;
  const rows=[['Overdue rent',ready?overdue.length:null,ready?fmt(overdue.reduce((s,r)=>s+r.amount,0)):null,()=>onFinance('rent','check'),'text-coral'],['Rent due today',ready?due.length:null,ready?fmt(due.reduce((s,r)=>s+r.amount,0)):null,()=>onFinance('rent','check'),'text-amber'],['Checkouts to confirm',checkout.length,null,onRooms,'text-amber'],['Bills due in next 7 days or overdue this month',bills?.length??null,bills?fmt(bills.reduce((s,b)=>s+Number(b.amount),0)):null,()=>onFinance('upcoming'),'text-ink']];
  return <Card className="overflow-hidden"><div className="border-b border-border px-4 py-3"><h2 className="font-semibold text-ink">Needs attention</h2><p className="text-xs text-slate2">Current billing month · all properties</p></div>{state?.error&&<div className="p-3 text-sm text-slate2">Could not load rent tasks. <Btn onClick={()=>setRetry(v=>v+1)}>Retry</Btn></div>}{ready&&bills!==null&&rows.every(r=>r[1]===0)&&<p className="flex items-center gap-2 p-4 text-sm text-leaf"><CheckCircle2 className="h-4 w-4"/>No urgent items in these categories.</p>}<div className="divide-y divide-border">{rows.map(([label,count,amount,action,color])=><button key={label} type="button" onClick={action} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left hover:bg-mist"><span className="min-w-0 flex-1 text-sm font-medium">{label}</span><span className={`text-sm font-semibold tabular-nums ${count?color:'text-slate2'}`}>{count===null?'—':count}{count>0&&amount?' · '+amount:''}</span><ChevronRight className="h-4 w-4 shrink-0 text-slate2"/></button>)}</div></Card>;
}
