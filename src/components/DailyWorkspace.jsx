import { extensionMessageContext } from '../utils/paymentMessage';
import { noticeRenewal } from '../utils/noticeRenewal';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Search,X,ChevronRight,ChevronDown,AlertTriangle,DoorOpen,ReceiptText,ClipboardList} from 'lucide-react';
import {Btn,IconBtn,fmt,WhatsAppLink} from './ui';
import {isVacancyMatch} from '../utils/enquiryMatches';
import {supabase} from '../lib/supabase';
import {attentionBills,billAttentionWindow,kolkataToday} from '../utils/upcomingBills';
import {ensurePaymentRecords,fetchPaymentRecords,fetchPriorRentBalances} from '../services/paymentService';
import {computeRecordStatus,recordDaysOverdue,STATUS} from '../utils/paymentStatus';

export function WorkspaceSearch({tenants,properties,onTenant,onNavigate,onFinance,onAddTenant,canCollect=true,canExpenses=true,canBills=true,canReports=true}) {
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
  const actions=[['Add tenant',onAddTenant],...(canCollect?[['Record rent',()=>onFinance('rent','check')]]:[]),...(canExpenses?[['Add expense',()=>onFinance('expenses','add')]]:[]),['Check bed availability',()=>onNavigate('rooms')],...(canBills?[['Upcoming bills',()=>onFinance('upcoming')]]:[]),...(canReports?[['Monthly accounts',()=>onFinance('pl')]]:[])];
  return <><button ref={trigger} type="button" onClick={()=>setOpen(true)} aria-label="Search tenants, rooms and actions" className="inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-full bg-ink/[0.05] text-sm text-slate2 transition-colors hover:bg-ink/[0.09] hover:text-ink sm:w-auto sm:px-4"><Search className="h-[18px] w-[18px]"/><span className="hidden sm:inline">Search</span><kbd className="hidden rounded border border-border bg-white px-1.5 py-0.5 text-xs lg:block">Ctrl / ⌘ K</kbd></button>{open&&createPortal(<dialog ref={dialog} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===dialog.current)close();}} aria-label="Search workspace" className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40"><div className="flex items-center gap-2 border-b border-border p-3"><Search className="h-5 w-5 text-slate2"/><input autoFocus type="search" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Search" placeholder="Name, phone, room or action" className="min-h-11 min-w-0 flex-1 bg-transparent text-base"/><IconBtn title="Close search" onClick={close}><X className="h-5 w-5"/></IconBtn></div><div className="max-h-[60dvh] overflow-y-auto p-2">{matches.map(t=><button key={t.id} onClick={()=>run(()=>onTenant(t.id))} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-mist"><span><span className="block text-sm font-semibold">{t.name}</span><span className="text-xs text-slate2">{properties.find(p=>p.id===t.propertyId)?.name} · Room {t.roomNumber}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-slate2"/></button>)}{actions.filter(([label])=>!q||label.toLowerCase().includes(q)).map(([label,fn])=><button key={label} onClick={()=>run(fn)} className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-sm hover:bg-mist">{label}<ChevronRight className="h-4 w-4 text-slate2"/></button>)}{q&&!matches.length&&!actions.some(([label])=>label.toLowerCase().includes(q))&&<p className="p-4 text-sm text-slate2">No matches. Try another name or room.</p>}</div></dialog>,document.body)}</>;
}

export function DailyAttention({properties,tenants,active,revision,roomsVersion,onFinance,onCheckout,onEnquiryMatches,upiId,onTenant,renderBoard,canCollect=true,canBills=true,canReports=true}) {
  const [state,setState]=useState(null);
  const [retry,setRetry]=useState(0);
  const [checkoutOpen,setCheckoutOpen]=useState(false);
  const [matches,setMatches]=useState(null);
  const ids=properties.map(p=>p.id).join(','),org=properties[0]?.organization_id;
  const hasEnquiries=Boolean(onEnquiryMatches);
  useEffect(()=>{
    if(!active||!hasEnquiries||!supabase)return;
    let current=true;
    const load=()=>{
      supabase.rpc('stayb_vacancy_followups').then(({data,error})=>{
        if(current)setMatches({org,count:!error&&Array.isArray(data)?data.filter(isVacancyMatch).length:null});
      }).catch(()=>{if(current)setMatches({org,count:null});});
    };
    load();
    const refresh=()=>{if(document.visibilityState==='visible')load();};
    const timer=window.setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    return ()=>{current=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[active,hasEnquiries,org,roomsVersion]);
  const [today,setToday]=useState(kolkataToday);
  useEffect(()=>{
    if(!active)return;
    const refresh=()=>setToday(kolkataToday());
    refresh();
    const timer=window.setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[active]);
  const ym=today.slice(0,7);
  useEffect(()=>{
    if(!active||!ids)return;
    let current=true;
    const load=async()=>{
      const groups=canCollect?await Promise.all(ids.split(',').map(async id=>{
        const generation=await ensurePaymentRecords(id,ym);
        const [records,past]=await Promise.all([fetchPaymentRecords(id,ym),fetchPriorRentBalances(id,ym).then(rows=>({rows})).catch(()=>({error:true,rows:[]}))]);
        return {records:records.map(r=>({...r,propertyId:id})),previous:past.rows.map(r=>({...r,propertyId:id})),previousError:Boolean(past.error),review:generation?.needs_review??0};
      })):[];
      const window=billAttentionWindow(today);
      const {data,error}=canBills?await supabase.from('upcoming_bills').select('*,upcoming_bill_payments(due_on,paid_on,amount)').eq('organization_id',org).lt('first_due',window.end).or('end_before.is.null,end_before.gt.'+window.start).gte('upcoming_bill_payments.due_on',window.start).lt('upcoming_bill_payments.due_on',window.end):{data:[],error:null};
      return {ids,ym,today,records:groups.flatMap(g=>g.records),previous:groups.some(g=>g.previousError)?[]:groups.flatMap(g=>g.previous),previousError:groups.some(g=>g.previousError),generationReview:groups.reduce((n,g)=>n+g.review,0),bills:error?null:attentionBills(data??[],window)};
    };
    load().then(v=>{if(current)setState(v)}).catch(()=>{if(current)setState({ids,ym,today,error:true})});
    return ()=>{current=false;};
  },[active,ids,org,today,ym,revision,retry,canCollect,canBills]);
  const ready=state?.ids===ids&&state?.ym===ym&&state?.today===today&&!state.error;
  const byId=new Map(tenants.map(t=>[t.id,t]));
  const records=ready?state.records.filter(r=>!r.extensionProjection&&!noticeRenewal(r,byId.get(r.tenantId),ym)):[];
  const overdue=records.filter(r=>computeRecordStatus(r,ym)===STATUS.OVERDUE),due=records.filter(r=>computeRecordStatus(r,ym)===STATUS.DUE_TODAY);
  const checkout=tenants.filter(t=>t.noticeEndDate&&t.noticeEndDate<=today)
    .sort((a,b)=>a.noticeEndDate.localeCompare(b.noticeEndDate));
  const bills=ready?state.bills:null;
  const billingTotal=bills?.reduce((sum,b)=>sum+Number(b.remaining??b.amount),0);
  const extensionReview=ready?state.records.concat(state.previous).filter(r=>r.extensionProjection&&(!r.extensionProjection.posted||r.extensionProjection.due>0)):[];
  const previous=ready?state.previous.filter(r=>!r.extensionProjection):[];
  const previousTotal=previous.reduce((sum,r)=>sum+Number(r.amount||0),0);
  const rentCount=ready?overdue.length+due.length:null;
  const rentTotal=ready?overdue.concat(due).reduce((sum,r)=>sum+Number(r.amount||0),0):null;
  const lateList=overdue.map(r=>({...r,days:recordDaysOverdue(r,ym)})).sort((a,b)=>b.days-a.days);
  const propName=id=>properties.find(p=>p.id===id)?.name;
  function shortcut({label,Icon,value,action,expanded}){
    const Chevron=expanded?ChevronDown:ChevronRight;
    return <button type="button" className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left hover:bg-mist"
      onClick={action} aria-expanded={expanded} aria-controls={expanded===undefined?undefined:'today-pending-checkouts'}>
      <Icon className="h-[17px] w-[17px] shrink-0 text-tint" aria-hidden="true"/>
      <span className="min-w-0 flex-1 text-sm font-semibold">{label}</span>
      {value!=null&&<span className="text-sm tabular-nums text-slate2">{value}</span>}
      <Chevron className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true"/>
    </button>;
  }
  const shortcuts = (
    <section aria-label="Today shortcuts" className="divide-y divide-border overflow-hidden rounded-[18px] bg-white shadow-card">
      {canCollect&&shortcut({label:'Rent due',Icon:ReceiptText,value:rentCount?fmt(rentTotal):rentCount,action:()=>onFinance('rent','due')})}
      {extensionReview.length>0&&shortcut({label:'Extension payment review',Icon:ReceiptText,value:extensionReview.length,action:()=>onFinance('rent',state.records.some(r=>r.extensionProjection&&!r.extensionProjection.posted)?'due':'earlier')})}
      {previous.length>0&&shortcut({label:'Earlier rent balances',Icon:ReceiptText,value:fmt(previousTotal),action:()=>onFinance('rent','earlier')})}
      {ready&&state.previousError&&<p role="alert" className="px-3 py-2 text-sm text-slate2">Could not load earlier balances. <button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>}
      {canReports&&ready&&state.generationReview>0&&<p role="alert" className="px-3 py-2 text-sm text-coral">{state.generationReview} monthly rent records need owner review before billing. <button type="button" className="underline" onClick={()=>onFinance('pl')}>Review report</button></p>}
      {state?.error&&<p className="px-3 py-2 text-sm text-slate2">Could not load rent totals. <Btn onClick={()=>setRetry(v=>v+1)}>Retry</Btn></p>}
      {shortcut({label:'Checkouts pending',Icon:DoorOpen,value:checkout.length,action:()=>setCheckoutOpen(v=>!v),expanded:checkoutOpen})}
      <div id="today-pending-checkouts" hidden={!checkoutOpen}>
        {checkout.length ? <ul className="divide-y divide-border px-3">
          {checkout.map(t=>{
            const record=ready&&state.records.find(r=>r.occupancyId===t.occupancyId);
            const notice=record&&noticeRenewal(record,t,ym);
            const extension=extensionMessageContext(notice,t);
            return <li key={t.occupancyId??t.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold">{t.name}</p>
              <p className="text-xs text-slate2">{propName(t.propertyId)} · Room {t.roomNumber} · Bed {t.bedNumber}</p>
            </div>
            <div className="flex items-center gap-2">
              {extension && import.meta.env.VITE_STAYB_EARLY_RECEIPTS!=='true' && <WhatsAppLink name={t.name} phone={t.phone} roomNumber={t.roomNumber} bedNumber={t.bedNumber} rent={notice.quote.due} extension={extension} organizationId={org} upiId={upiId} className="min-h-11 min-w-11"/>}
              <button type="button" className="min-h-11 text-sm font-semibold text-tint" onClick={()=>onCheckout(t)}>Review checkout</button>
            </div>
          </li>})}
        </ul> : <p className="px-3 py-3 text-sm text-slate2">No checkouts pending.</p>}
      </div>
      {hasEnquiries&&shortcut({label:'Enquiry matches',Icon:ClipboardList,value:matches?.org===org?matches?.count:null,action:onEnquiryMatches})}
    </section>
  );
  return <>
    {renderBoard?.(shortcuts) ?? shortcuts}
    {canBills&&<section aria-label="Upcoming bills shortcut" className="overflow-hidden rounded-[18px] bg-white shadow-card">
      {shortcut({label:'Bills due',Icon:ReceiptText,value:bills?.length?fmt(billingTotal):bills?.length,action:()=>onFinance('upcoming')})}
    </section>}
    {lateList.length>0&&<section className="rounded-[18px] bg-white px-4 pb-2 pt-3.5 shadow-card">
      <div className="flex items-center gap-1.5 text-[15px] font-semibold text-late"><AlertTriangle className="h-4 w-4" aria-hidden="true"/>Overdue rent
        <button type="button" onClick={()=>onFinance('rent','check')} className="ml-auto flex min-h-9 items-center gap-1 text-sm font-normal text-slate2 hover:text-ink">{lateList.length>3?`See all ${lateList.length}`:'Open rent'}<ChevronRight className="h-4 w-4" aria-hidden="true"/></button></div>
      {lateList.slice(0,3).map((r,i)=><div key={r.id} className={`flex items-center gap-3 py-2.5 ${i?'border-t border-border':''}`}>
        <button type="button" onClick={()=>onTenant?.(r.tenantId)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-late/15 font-display text-sm font-bold text-late">{r.name.split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase()}</span>
          <span className="min-w-0"><span className="block truncate text-[15px] font-semibold text-ink">{r.name}</span><span className="block truncate text-[13px] text-slate2">{propName(r.propertyId)} · Room {r.roomNumber} · Bed {r.bedNumber}</span><span className="block text-[13px] text-slate2">{fmt(r.amount)} · {r.days} {r.days===1?'day':'days'} late</span></span>
        </button>
        {r.phone&&<WhatsAppLink name={r.name} phone={r.phone} roomNumber={r.roomNumber} bedNumber={r.bedNumber} rent={r.amount} partialTotal={r.partialTotal} upiId={upiId} organizationId={org} label="Remind" className="shrink-0 min-h-9"/>}
      </div>)}
    </section>}
  </>;
}
