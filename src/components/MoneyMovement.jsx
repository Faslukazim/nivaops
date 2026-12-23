import {useEffect,useRef,useState} from 'react'
import {Plus,RefreshCw,ArrowDownLeft,ArrowUpRight,ArrowLeftRight,Wallet,Landmark} from 'lucide-react'
import {supabase} from '../lib/supabase'
import {dateInIndia} from '../utils/receiptDate'
import {fmt,Card,Btn,LoadingBtn} from './ui'
import ActionSheet from './ActionSheet'
import {useToast} from '../lib/toast.jsx'

const typeLabels={owner_funding:'Owner funding',owner_withdrawal:'Owner withdrawal',loan_received:'Business loan received',loan_repayment:'Business loan repayment',account_transfer:'Account transfer'}
const kindLabels={bank:'Bank account',cash:'Cash',clearing:'Owner collection / clearing'}
const field='mt-1 min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2 text-base text-ink'
const note='text-xs leading-relaxed text-slate2'
const today=()=>dateInIndia()
const cash=n=>fmt(n,2)
const intPaise=n=>Math.round(Number(n||0)*100)
const emptyForm=()=>({kind:'owner_funding',day:today(),amount:'',from_account:'',to_account:'',loan:'',principal:'',interest:'',reference:'',note:'',label:'',account:''})

function MoveForm({data,form,set,busy,submit}){
  const k=form.kind,from=['owner_withdrawal','loan_repayment','account_transfer'].includes(k),to=['owner_funding','loan_received','account_transfer'].includes(k),isLoan=k==='loan_received'||k==='loan_repayment'
  const total=(intPaise(form.principal)+intPaise(form.interest))/100
  const accounts=data.accounts.filter(a=>a.opened_on<=form.day)
  const options=accounts.map(a=><option key={a.id} value={a.id}>{a.label}</option>)
  return <form onSubmit={e=>{e.preventDefault();submit('movement',{kind:k,day:form.day,amount:k==='loan_repayment'?total:form.amount,from_account:from?form.from_account:null,to_account:to?form.to_account:null,loan:isLoan?form.loan:null,principal:k==='loan_repayment'?form.principal:null,interest:k==='loan_repayment'?form.interest:null,reference:form.reference,note:form.note})}} className="space-y-3 text-sm">
    <label className="block font-medium">Money movement<select className={field} value={k} onChange={e=>set('kind',e.target.value)}>{Object.entries(typeLabels).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
    <p className={note}>{({owner_funding:'Your personal money entering the business. Not business revenue.',owner_withdrawal:'Business money going to you. Not an operating expense.',loan_received:'Money from a business lender. Increases cash and loan principal, not profit.',loan_repayment:'Split the amount into principal and interest. Principal is not an operating expense.',account_transfer:'Move funds between two tracked business accounts. No change to consolidated cash or profit.'})[k]}</p>
    <label className="block">Date<input className={field} required type="date" min="2026-12-01" max={data.today} value={form.day} onChange={e=>set('day',e.target.value)}/></label>
    {from&&<label className="block">From account<select className={field} required value={form.from_account} onChange={e=>set('from_account',e.target.value)}><option value="">Choose account</option>{options}</select></label>}
    {to&&<label className="block">To account<select className={field} required value={form.to_account} onChange={e=>set('to_account',e.target.value)}><option value="">Choose account</option>{options}</select></label>}
    {isLoan&&<label className="block">Business loan<select className={field} required value={form.loan} onChange={e=>set('loan',e.target.value)}><option value="">Choose loan</option>{data.loans.filter(l=>l.opened_on<=form.day).map(l=><option key={l.id} value={l.id}>{l.label} · {cash(l.outstanding)} outstanding</option>)}</select></label>}
    {k==='loan_repayment'?<>
      <div className="grid grid-cols-2 gap-2"><label>Principal (₹)<input required type="number" min="0" step=".01" inputMode="decimal" className={field} value={form.principal} onChange={e=>set('principal',e.target.value)}/></label><label>Interest (₹)<input required type="number" min="0" step=".01" inputMode="decimal" className={field} value={form.interest} onChange={e=>set('interest',e.target.value)}/></label></div>
      <p className="font-semibold">Total repayment: {cash(total)}</p></>:<label className="block">Amount (₹)<input required type="number" min=".01" step=".01" inputMode="decimal" className={field} value={form.amount} onChange={e=>set('amount',e.target.value)}/></label>}
    <label className="block">Reference (optional)<input className={field} maxLength="100" value={form.reference} onChange={e=>set('reference',e.target.value)}/></label>
    <label className="block">Note (optional)<input className={field} maxLength="500" value={form.note} onChange={e=>set('note',e.target.value)}/></label>
    <p className={note}>Only add new money movements. Existing rent, income, expenses, deposits and old withdrawals are listed automatically; don't enter them twice.</p>
    <LoadingBtn type="submit" loading={busy} loadingText="Recording…" className="w-full">Record movement</LoadingBtn>
  </form>
}

export default function MoneyMovement({company,active,revision,onChanged}){
  const toast=useToast()
  const [open,setOpen]=useState(false),[view,setView]=useState('moves'),[period,setPeriod]=useState(()=>today().slice(0,7))
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[formError,setFormError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false)
  const [version,reload]=useState(0),[sheet,setSheet]=useState(null),[form,setForm]=useState(emptyForm),[query,setQuery]=useState(''),[unassignedOnly,setUnassignedOnly]=useState(true)
  const [limit,setLimit]=useState(25)
  const posting=useRef(false),attempt=useRef(null)
  const scope=company+'|'+period
  const data=snapshot?.scope===scope?snapshot.data:null
  useEffect(()=>{
    if(!active||!open||!company)return
    let alive=true;setLoading(true);setError('')
    supabase.rpc('money_ledger',{p_company:company,p_period:period}).then(({data,error})=>{
      if(!alive)return;if(error)throw error;setSnapshot({scope,data})
    }).catch(e=>{if(alive)setError(e.message||'Could not load money ledger.')}).finally(()=>{if(alive)setLoading(false)})
    return ()=>{alive=false}
  },[active,open,company,period,version,revision])
  useEffect(()=>{setSheet(null);setLimit(25)},[company,period])
  function edit(k,v){setForm(p=>({...p,[k]:v}))}
  function show(type,extra={}){setForm({...emptyForm(),...extra});setFormError('');setSheet(type);attempt.current=null}
  async function submit(operation,payload){
    if(posting.current)return;posting.current=true;setBusy(true);setFormError('')
    const signature=JSON.stringify([company,operation,payload])
    if(attempt.current?.signature!==signature)attempt.current={signature,id:crypto.randomUUID()}
    try{
      const {error}=await supabase.rpc('money_manage',{p_company:company,p_request:attempt.current.id,p_operation:operation,p_payload:payload})
      if(error)throw error
      attempt.current=null;setSheet(null);reload(v=>v+1);onChanged?.();toast.success(({movement:'Money movement recorded',account:'Account added',loan:'Loan added',reconcile:'Balance checked',assign:'Account assignment saved',reverse:'Movement reversed'})[operation]||'Saved')
    }catch(e){setFormError(e.message||'Could not save. Retry with the same details.')}
    finally{posting.current=false;setBusy(false)}
  }
  const choose=v=>{setView(v);setLimit(25);setQuery('')}
  const names=id=>data?.accounts.find(a=>a.id===id)?.label||'—'
  const total=(data?.accounts??[]).reduce((n,a)=>n+intPaise(a.expected),0)/100
  const pending=data?.unassigned?.count??0
  const validMoves=(data?.movements??[]).filter(m=>!m.reversed_at)
  const amountFor=k=>validMoves.filter(m=>m.kind===k).reduce((n,m)=>n+intPaise(m.amount),0)/100
  const netOwner=amountFor('owner_funding')-amountFor('owner_withdrawal')-Number(data?.legacy?.withdrawals||0)
  const loanTotal=(data?.loans??[]).reduce((n,l)=>n+intPaise(l.outstanding),0)/100
  const sourceRows=(data?.sources??[]).filter(s=>(!unassignedOnly||!s.account)&&[s.label,s.kind,s.reference,s.value,s.day].join(' ').toLowerCase().includes(query.toLowerCase()))
  return <Card className="min-w-0 overflow-hidden">
    <details open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary className="min-h-12 cursor-pointer list-none px-4 py-3 font-semibold">Money movement & accounts <span className="float-right text-xs text-slate2">Owner only</span></summary>
      <div className="space-y-3 border-t border-border p-3">
      {error&&<div role="alert" className="rounded-xl bg-mist p-3 text-sm text-coral">{error} <button className="min-h-11 underline" onClick={()=>reload(v=>v+1)}>Retry</button></div>}
      {!data&&!error&&<p role="status" className="py-3 text-sm text-slate2">Loading money ledger…</p>}
      {data&&<>
        <div className="flex items-center gap-2"><input aria-label="Money ledger month" type="month" min="2026-12" max={data.today.slice(0,7)} className="min-h-11 flex-1 rounded-xl border border-border px-3 text-sm" value={period} onChange={e=>setPeriod(e.target.value)}/><button type="button" aria-label="Refresh money ledger" disabled={loading} className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-border" onClick={()=>reload(v=>v+1)}><RefreshCw size={18} className={loading?'motion-safe:animate-spin':''}/></button></div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-xl bg-mist p-3"><p className={note}>Expected tracked balance · today</p><strong className="block text-lg">{data.accounts.length?cash(total):'Not set up'}</strong></div>
          <div className="rounded-xl bg-mist p-3"><p className={note}>Outstanding business loans</p><strong className="block text-lg">{data.loans.length?cash(loanTotal):'Not set up'}</strong></div>
        </div>
        <p className={note}>{pending?pending+' recorded transactions still need an account. Expected balance is incomplete.':data.accounts.length?'Reconcile each balance with the actual statement or cash count.':'Add accounts with actual opening balances first.'}</p>
        {pending>0&&<p className={note}>Unassigned: {cash(data.unassigned.incoming)} received · {cash(data.unassigned.outgoing)} paid.</p>}
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Money ledger sections">{[['moves','Movements'],['accounts','Accounts'],['sources','Recorded transactions'],['loans','Loans']].map(([v,label])=><button key={v} type="button" aria-pressed={view===v} onClick={()=>choose(v)} className="min-h-11 rounded-lg border border-border px-2 text-xs font-medium aria-pressed:bg-ink aria-pressed:text-white">{label}</button>)}</div>
        {view==='moves'&&<section className="space-y-2">
          <div className="flex justify-between gap-2 items-center"><p className="text-xs text-slate2">Net owner funding this month <strong className="block text-base text-ink">{cash(netOwner)}</strong></p><Btn variant="primary" disabled={data.closed||!data.accounts.length} onClick={()=>show('movement')}><Plus size={16}/>Add movement</Btn></div>
          {data.ownerActivity&&<p className={note}>Since 1 Dec 2026: introduced {cash(data.ownerActivity.funding)} · withdrawn {cash(data.ownerActivity.withdrawals)} · net {cash((intPaise(data.ownerActivity.funding)-intPaise(data.ownerActivity.withdrawals))/100)}. Recorded movements, not total owner equity.</p>}
          {data.legacy.withdrawals>0&&<p className={note}>Includes {cash(data.legacy.withdrawals)} earlier owner withdrawals recorded in Expenses.</p>}
          {data.legacy.loan_emi>0&&<p className={note}>Earlier Loan &amp; EMI payments {cash(data.legacy.loan_emi)} are already counted in cash. Their principal/interest split is not known.</p>}
          {!data.accounts.length&&<button className="min-h-11 text-sm underline" onClick={()=>choose('accounts')}>Set up accounts first</button>}
          {!data.movements.length&&<p className="py-3 text-sm text-slate2">No new money movements this month.</p>}
          <ul className="divide-y divide-border">{data.movements.map(m=><li key={m.id} className="py-3 text-sm">
            <div className="flex items-start justify-between gap-2"><p className="font-semibold">{typeLabels[m.kind]}{m.reversed_at?' · Reversed':''}</p><strong className="shrink-0">{cash(m.amount)}</strong></div>
            <p className={note}>{m.day} · {m.from_account?names(m.from_account):m.kind==='owner_funding'?'Owner':'Lender'} → {m.to_account?names(m.to_account):m.kind==='owner_withdrawal'?'Owner':'Lender'}</p>
            {m.kind==='loan_repayment'&&<p className={note}>Principal {cash(m.principal)} · Interest {cash(m.interest)}</p>}
            {m.reference&&<p className={note}>{m.reference}</p>}{m.note&&<p className={note}>{m.note}</p>}
            {!m.reversed_at&&!data.closed&&<button type="button" onClick={()=>show('reverse',{movement:m.id})} className="min-h-11 text-xs text-coral underline">Reverse</button>}
          </li>)}</ul>
        </section>}
        {view==='accounts'&&<section className="space-y-2"><div className="flex items-center justify-between gap-2"><p className="font-semibold text-sm">Tracked accounts</p><Btn variant="secondary" onClick={()=>show('account',{kind:'bank'})}><Plus size={16}/>Add account</Btn></div>
          <p className={note}>Use only business money in each bank, cash or owner clearing account. Prefer the same opening date for all accounts, with the balance at the start of that date.</p>
          {data.accounts.map(a=><div className="rounded-xl border border-border p-3 space-y-1" key={a.id}><div className="flex justify-between gap-2"><strong className="text-sm break-words">{a.label}</strong><strong className="shrink-0">{cash(a.expected)}</strong></div><p className={note}>{kindLabels[a.kind]} · Opening {cash(a.opening_balance)} on {a.opened_on}</p>
            {a.reconciliation?<p className="text-xs">Checked {a.reconciliation.day}: actual {cash(a.reconciliation.actual)} · Difference <strong className={intPaise(a.reconciliation.actual)-intPaise(a.reconciliation.expected)!==0?'text-coral':'text-tint'}>{cash((intPaise(a.reconciliation.actual)-intPaise(a.reconciliation.expected))/100)}</strong></p>:<p className={note}>Not reconciled yet.</p>}
            <Btn variant="ghost" size="sm" onClick={()=>show('reconcile',{account:a.id})}>Reconcile</Btn></div>)}
        </section>}
        {view==='loans'&&<section className="space-y-2"><div className="flex items-center justify-between gap-2"><p className="font-semibold text-sm">Business loans</p><Btn variant="secondary" onClick={()=>show('loan')}><Plus size={16}/>Add loan</Btn></div><p className={note}>Add each actual business liability. Opening principal is a balance, not cash received. Personal loans remain in Personal Fin.</p>
          {data.loans.map(l=><div className="rounded-xl border border-border p-3" key={l.id}><div className="flex items-center justify-between gap-2"><strong className="text-sm">{l.label}</strong><strong>{cash(l.outstanding)}</strong></div><p className={note}>Opening principal {cash(l.opening_principal)} · {l.opened_on}</p></div>)}
        </section>}
        {view==='sources'&&<section className="space-y-2"><p className={note}>These are existing cash receipts and payments. Assign an account; no duplicate expense or income is created.</p><input type="search" aria-label="Search transactions" placeholder="Name, category, reference or amount" className={field} value={query} onChange={e=>{setQuery(e.target.value);setLimit(25)}}/><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={unassignedOnly} onChange={e=>{setUnassignedOnly(e.target.checked);setLimit(25)}}/>Unassigned only</label>
          <p className={note}>{sourceRows.length} recorded transactions</p><ul className="divide-y divide-border">{sourceRows.slice(0,limit).map(s=><li key={s.key} className="py-3 text-sm"><div className="flex items-start justify-between gap-2"><p className="min-w-0 break-words font-semibold">{s.label}</p><strong className={'shrink-0 '+(s.value<0?'text-coral':'text-tint')}>{cash(s.value)}</strong></div><p className={note}>{s.day} · {s.kind.replaceAll('_',' ')}{s.method?' · '+s.method:''}{s.reference?' · '+s.reference:''}</p><button className="min-h-11 font-medium text-xs underline" disabled={!data.accounts.length} onClick={()=>show('assign',{source:s.key,account:s.account||'',sourceDay:s.day,sourceLabel:s.label})}>{s.account?names(s.account):'Assign account'}</button></li>)}</ul>
          {limit<sourceRows.length&&<button type="button" className="min-h-11 text-sm underline" onClick={()=>setLimit(n=>n+25)}>Show more</button>}
        </section>}
      </>}
      </div>
    </details>
    {data&&<ActionSheet open={!!sheet} title={({movement:'Record money movement',account:'Add account',loan:'Add business loan',reconcile:'Reconcile balance',assign:'Assign recorded transaction',reverse:'Reverse movement'})[sheet]||'Money movement'} onClose={()=>{if(!busy)setSheet(null)}}>
      {formError&&<p role="alert" className="rounded-xl bg-mist p-2 text-sm text-coral">{formError}</p>}
      {sheet==='movement'&&<MoveForm data={data} form={form} set={edit} busy={busy} submit={submit}/>}
      {sheet==='account'&&<form className="space-y-3 text-sm" onSubmit={e=>{e.preventDefault();submit('account',{label:form.label,kind:form.kind,day:form.day,amount:form.amount})}}><label className="block">Account name<input required maxLength="80" className={field} value={form.label} onChange={e=>edit('label',e.target.value)} placeholder="e.g. HDFC business"/></label><label className="block">Type<select className={field} value={form.kind} onChange={e=>edit('kind',e.target.value)}>{Object.entries(kindLabels).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label><label className="block">Opening date<input required type="date" min="2026-12-01" max={data.today} value={form.day} onChange={e=>edit('day',e.target.value)} className={field}/></label><label className="block">Opening balance at start of date (₹)<input required type="number" step=".01" className={field} value={form.amount} onChange={e=>edit('amount',e.target.value)}/></label><p className={note}>Do not include unrelated personal money in a clearing account. Opening balances are not new income.</p><LoadingBtn type="submit" loading={busy} className="w-full">Create account</LoadingBtn></form>}
      {sheet==='loan'&&<form className="space-y-3 text-sm" onSubmit={e=>{e.preventDefault();submit('loan',{label:form.label,day:form.day,amount:form.amount,reference:form.reference})}}><label className="block">Loan / lender name<input required maxLength="80" className={field} value={form.label} onChange={e=>edit('label',e.target.value)}/></label><label className="block">Opening date<input required type="date" min="2026-12-01" max={data.today} className={field} value={form.day} onChange={e=>edit('day',e.target.value)}/></label><label className="block">Opening principal outstanding (₹)<input required type="number" min="0" step=".01" className={field} value={form.amount} onChange={e=>edit('amount',e.target.value)}/></label><label>Reference (optional)<input className={field} maxLength="100" value={form.reference} onChange={e=>edit('reference',e.target.value)}/></label><p className={note}>For a brand new loan, use ₹0 opening and record a Loan received movement separately.</p><LoadingBtn type="submit" loading={busy} className="w-full">Create loan</LoadingBtn></form>}
      {sheet==='reconcile'&&<form className="space-y-3 text-sm" onSubmit={e=>{e.preventDefault();submit('reconcile',{account:form.account,day:form.day,amount:form.amount,note:form.note})}}><strong>{names(form.account)}</strong><label className="block">Balance as of end of day<input required type="date" min={data.accounts.find(a=>a.id===form.account)?.opened_on} max={data.today} className={field} value={form.day} onChange={e=>edit('day',e.target.value)}/></label><label className="block">Actual statement / cash balance (₹)<input required type="number" step=".01" className={field} value={form.amount} onChange={e=>edit('amount',e.target.value)}/></label><label>Note (optional)<input className={field} maxLength="500" value={form.note} onChange={e=>edit('note',e.target.value)}/></label><p className={note}>This checks differences. It never changes income, expenses or the expected balance.</p><LoadingBtn type="submit" loading={busy} className="w-full">Save reconciliation</LoadingBtn></form>}
      {sheet==='assign'&&<form className="space-y-3 text-sm" onSubmit={e=>{e.preventDefault();submit('assign',{source:form.source,account:form.account||null})}}><p className="font-semibold">{form.sourceLabel} · {form.sourceDay}</p><label className="block">Account<select className={field} value={form.account} onChange={e=>edit('account',e.target.value)}><option value="">Unassigned</option>{data.accounts.filter(a=>a.opened_on<=form.sourceDay).map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label><LoadingBtn type="submit" loading={busy} className="w-full">Save account</LoadingBtn></form>}
      {sheet==='reverse'&&<form className="space-y-3 text-sm" onSubmit={e=>{e.preventDefault();submit('reverse',{movement:form.movement,note:form.note})}}><p>Reverse this new movement? The original stays in history.</p><label className="block">Reason<input className={field} required maxLength="500" value={form.note} onChange={e=>edit('note',e.target.value)}/></label><LoadingBtn type="submit" variant="destructive" loading={busy} className="w-full">Confirm reversal</LoadingBtn></form>}
    </ActionSheet>}
  </Card>
}
