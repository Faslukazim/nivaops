import {useState,useEffect} from 'react';
import {supabase} from './lib/supabase';
import {Card,Btn,fmt} from './components/ui';
import {ShieldCheck, History, RefreshCw} from 'lucide-react';

import {ACCESS_LABELS as rights, MANAGER_ONLY_ACCESS, accessPreset} from './utils/workspaceAccess';

export function useFinanceAccess(company,active,preserveOnRefresh=false) {
  const [access,set]=useState(null);
  const [rev,refresh]=useState(0);
  useEffect(()=>{
    if(!company||!active)return;
    let current=true;
    set(previous=>preserveOnRefresh&&previous?.company===company?previous:null);
    supabase.rpc('finance_staff',{company}).then(({data,error})=>{
      if(current)set(error?{company,error:error.message}:{company,...data});
    }).catch(e=>{if(current)set({company,error:e.message});});
    return ()=>{current=false;};
  },[company,active,rev,preserveOnRefresh]);
  return {access:access?.company===company?access:null,reload:()=>refresh(v=>v+1)};
}

export function StaffPermissionEditor({person,company,reload}){
  const [chosen,set]=useState(person.rights||[]);
  const available=Object.entries(rights).filter(([id])=>person.role==='manager'||!MANAGER_ONLY_ACCESS.includes(id));
  const changed=[...chosen].sort().join(',')!==[...(person.rights||[])].sort().join(',');
  useEffect(()=>{set(person.rights||[]);explain('');},[person.id,JSON.stringify(person.rights||[])]);
  const [note,explain]=useState('');
  const [busy,save]=useState(false);
  const [error,fail]=useState('');
  async function submit(event){
    event.preventDefault();if(!changed||!note.trim())return;save(true);fail('');
    try {
      const {error}=await supabase.rpc('finance_staff',{company,target:person.id,permissions:chosen,explanation:note});
      if(error)throw error;
      explain('');reload();
    } catch(e){fail(e.message);}finally{save(false);}
  }
  return <details className="rounded-2xl border border-border p-4">
    <summary className="cursor-pointer break-words text-sm font-semibold">Permissions · {(person.rights||[]).length} enabled</summary>
    <p className="mt-2 text-xs text-slate2">These permissions apply across this workspace. Select only the duties this person needs. Portal, meals and communications require stay management.</p>
    <form className="mt-3 space-y-3" onSubmit={submit}>
      <div className="flex flex-wrap gap-2"><Btn type="button" variant="secondary" size="sm" onClick={()=>set(accessPreset(person.role))} disabled={busy}>Recommended {person.role} access</Btn><Btn type="button" variant="secondary" size="sm" onClick={()=>set([])} disabled={busy}>Clear access</Btn></div>
      <fieldset disabled={busy} className="grid sm:grid-cols-2 gap-2">
        {available.map(([id,label])=><label key={id} className="flex items-center gap-3 min-h-11 text-sm">
          <input type="checkbox" checked={chosen.includes(id)} disabled={MANAGER_ONLY_ACCESS.includes(id)&&!chosen.includes('stays')} onChange={e=>set(e.target.checked?[...chosen,id]:chosen.filter(x=>x!==id&&(id!=='stays'||!MANAGER_ONLY_ACCESS.includes(x))))}/>{label}
        </label>)}
      </fieldset>
      <label className="block text-sm">Reason for changing access
        <input required maxLength={500} value={note} onChange={e=>explain(e.target.value)} className="mt-1 w-full rounded-xl border border-border p-3"/>
      </label>
      {error&&<p role="alert">{error}</p>}
      <Btn type="submit" disabled={busy||!note.trim()||!changed||MANAGER_ONLY_ACCESS.some(id=>chosen.includes(id))&&!chosen.includes('stays')}>Save permissions</Btn>
    </form>
  </details>;
}

const label=s=>s.replaceAll('_',' ');
function Changes({row}){
  const a=row.previous||{}, b=row.current_values||{};
  const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>JSON.stringify(a[k])!==JSON.stringify(b[k]));
  const value=v=>v==null?'—':typeof v==='object'?JSON.stringify(v):String(v);
  return <details className="py-3">
    <summary className="cursor-pointer text-sm font-semibold capitalize">{label(row.source)} · {row.event.toLowerCase()}</summary>
    <p className="mt-2 break-all text-xs text-slate2">Record {row.record_id}</p>
    <dl className="mt-2 text-xs">{keys.map(k=><div key={k} className="border-t border-border py-2">
      <dt className="capitalize font-semibold">{label(k)}</dt>
      <dd className="break-words whitespace-pre-wrap">{value(a[k])} → {value(b[k])}</dd>
    </div>)}</dl>
  </details>;
}

export default function FinanceControls({company,tab,access,reload,onSelect,onTenant,active}){
  const [rows,set]=useState([]);
  const [error,fail]=useState('');
  const [busy,loading]=useState(false);
  const [rev,refresh]=useState(0);
  const [before,page]=useState(null);
  const [filter,select]=useState(0);
  const history=tab==='history';
  useEffect(()=>{
    if(!active||tab==='access')return;
    let current=true;
    loading(true);fail('');
    supabase.rpc(history?'finance_history':'finance_health',history?{company,before_id:before}:{company})
      .then(({data,error})=>{
        if(!current)return;
        if(error)throw error;
        set(data||[]);
      }).catch(e=>{if(current)fail(e.message);}).finally(()=>{if(current)loading(false);});
    return ()=>{current=false;};
  },[company,active,tab,history,before,rev]);
  if(tab==='access')return <Card className="space-y-4 p-4">
    <h2 className="font-display text-xl font-bold">Staff permissions</h2>
    <p className="text-sm text-slate2">Owners retain full access. New staff start without financial access. Checkout can require stays, collections and expenses together. Audit access includes financial details across all properties.</p>
    {access.staff?.length?access.staff.map(p=><div key={p.id} className="space-y-1"><p className="text-sm font-semibold break-words">{p.email||'Team member'} · {p.role}</p><StaffPermissionEditor person={p} company={company} reload={reload}/></div>):<p>Only owners are registered. Staff will appear here when they join.</p>}
  </Card>;
  const Icon=history?History:ShieldCheck;
  return <div className="space-y-3">
    <Card className="today-deck p-5">
      <div className="flex items-center gap-2"><Icon className="h-5 w-5 text-leaf"/><h2 className="font-display text-xl font-bold">{history?'Audit history':'Financial Health'}</h2>
        <button className="ml-auto rounded-xl p-3" aria-label="Refresh" onClick={()=>refresh(v=>v+1)}><RefreshCw size={17}/></button>
      </div>
      <p className="text-sm text-slate2">All properties · {history?'Changes recorded since tracking began, newest first.':'Review flags before correcting anything. Repeated amounts may be genuine.'}</p>
      {!history && !busy && !error && <div className="mt-4 flex flex-wrap gap-2">{['All','High','Review','Info'].map((t,i)=>
        <button key={t} aria-pressed={filter===i} className={'rounded-xl px-3 py-2 text-sm '+(filter===i?'bg-ink text-white':'bg-white text-ink')} onClick={()=>select(i)}>{t} {rows.filter(r=>!i||r.severity===i).length}</button>)}</div>}
    </Card>
    {error?<p role="alert">{error}</p>:busy?<p role="status">Checking records…</p>:<Card className="divide-y divide-border px-4">
      {!rows.length&&<p className="py-4">{history?'No more entries.':'No current flags.'}</p>}
      {history?rows.map(row=><article key={row.id} className="py-3">
        <p className="text-xs text-slate2 break-words">{new Date(row.recorded_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST · {row.actor_label||row.actor||'System'}</p>
        <p className="mt-1 text-sm break-words">{row.reason}</p><Changes row={row}/>
      </article>):rows.filter(r=>!filter||r.severity===filter).map((r,i)=><article key={i} className="py-4 text-sm">
        <div className="flex justify-between gap-2 font-semibold"><span className={r.severity===1?'text-coral':'text-ink'}>{r.issue}</span>{r.amount!=null&&<span>{fmt(r.amount,2)}</span>}</div>
        <p className="mt-1 break-words">{r.label}</p><p className="text-slate2">{r.detail}</p>
        <div className="mt-2 flex gap-2">
          {r.tenant && r.dest==='tenant' && access.rights.includes('stays') && <Btn size="sm" onClick={()=>onTenant(r.tenant)}>View tenant</Btn>}
          {r.dest==='expenses'&&access.rights.includes('expenses')&&<Btn size="sm" onClick={()=>onSelect('expenses')}>Review expenses</Btn>}
          {r.dest==='rent'&&access.rights.includes('collections')&&<Btn size="sm" onClick={()=>onSelect('rent')}>Collections</Btn>}
          {r.dest==='booking'&&<span>Review the advance history in Tenants → Bookings.</span>}
        </div>
      </article>)}
    </Card>}
    {history&&<div className="flex gap-2">
      {before&&<Btn onClick={()=>page(null)}>Newest</Btn>}
      {rows.length===40&&<Btn onClick={()=>page(rows.at(-1).id)}>Older entries</Btn>}
    </div>}
  </div>;
}
