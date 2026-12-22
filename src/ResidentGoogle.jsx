import {useState,useEffect,useRef} from 'react'
import {ArrowLeft,LogOut,ReceiptText} from 'lucide-react'
import {supabase} from './lib/supabase'
import {ResidentHome} from './ResidentHome'

const intentKey='stayb-google-connect-intent'
const inviteKey='stayb-resident-portal'
const button='inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#17221a] px-4 font-semibold text-white disabled:opacity-50'
const card='rounded-2xl border border-[#dcded4] bg-[#fffefa] p-4'
const rupee=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(n)||0)
const monthLabel=month=>new Date(month+'-02T12:00:00Z').toLocaleDateString('en-IN',{month:'long',year:'numeric',timeZone:'Asia/Kolkata'})
const dayLabel=value=>value?new Date(value).toLocaleDateString('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'}):'Date unavailable'

export async function beginResidentGoogle(claim=false){
  if(claim)sessionStorage.setItem(intentKey,String(Date.now()));else sessionStorage.removeItem(intentKey)
  const {error}=await supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:window.location.origin+'/',queryParams:{prompt:'select_account'}}})
  if(error){sessionStorage.removeItem(intentKey);throw error}
}

export function ResidentLoginScreen(){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function signIn(){if(busy)return;setBusy(true);setError('');try{await beginResidentGoogle(false)}catch(e){setError(e.message);setBusy(false)}}
  return <main className="min-h-dvh bg-[#efeadf] text-[#17221a]">
    <header className="bg-[#0f1712] px-5 py-8 text-[#f2eee5]"><div className="mx-auto max-w-md"><img src="/stayb/logo.png" width="96" height="35" alt="StayB"/><h1 className="mt-5 font-['Instrument_Serif',Georgia,serif] text-5xl">My StayB</h1><p className="mt-2 text-sm">Your stay, meals and rent in one place.</p></div></header>
    <section className="mx-auto max-w-md space-y-4 px-4 py-5"><div className={card+' space-y-3'}><h2 className="text-lg font-semibold">Welcome back</h2><button className={button} disabled={busy} onClick={signIn}>{busy?'Connecting…':'Continue with Google'}</button>{error&&<p role="alert" className="text-sm">{error}</p>}<p className="text-sm text-[#566158]">First time? Open the private invite sent by StayB to connect your stay.</p></div></section>
  </main>
}

export function RentHistory({ledger,onBack}){
  const [selected,setSelected]=useState(null)
  const current=ledger.bills.find(b=>b.month===ledger.month)
  return <main className="min-h-dvh bg-[#efeadf] text-[#17221a] pb-8">
    <header className="bg-[#0f1712] text-[#f2eee5] p-5"><div className="mx-auto max-w-md"><button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm" onClick={onBack}><ArrowLeft size={18}/>Home</button><h1 className="text-3xl font-semibold">Rent & receipts</h1></div></header>
    <section className="mx-auto max-w-md space-y-4 px-4 py-5">
      <div className={card}><p className="text-sm text-[#566158]">{monthLabel(ledger.month)}</p>{current?<><p className="mt-2 text-3xl font-semibold tabular-nums">{rupee(current.outstanding)}</p><p className="text-sm">{current.status==='paid'?'Settled':'Outstanding · due day '+current.dueDay}</p><p className="mt-2 text-xs text-[#566158]">Recorded charge {rupee(current.billed)} · Received {rupee(current.received)}{current.deduction>0?' · Adjusted '+rupee(current.deduction):''}</p></>:<p className="mt-2">No saved bill for this month yet.</p>}</div>
      <p className="text-xs leading-relaxed text-[#566158]">Based on recorded StayB charges and receipts for your current stay. Contact management if a payment has not been recorded.</p>
      {ledger.bills.map(bill=>{
        const receipts=[...(bill.installments??[]),...(bill.finalReceipt?[bill.finalReceipt]:[])]
        return <article className={card} key={bill.month}><div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{monthLabel(bill.month)}</h2><span className="text-xs font-semibold text-[#42684c]">{bill.status==='paid'?'Settled':rupee(bill.outstanding)+' due'}</span></div>
          <p className="mt-2 text-sm text-[#566158]">Charge {rupee(bill.billed)} · Received {rupee(bill.received)}{bill.deduction>0?' · Adjusted '+rupee(bill.deduction):''}</p>
          {receipts.map((rec,i)=><button type="button" key={i} className="mt-3 flex min-h-11 w-full items-center justify-between gap-2 border-t border-[#e6e4db] pt-2 text-left text-sm" onClick={()=>setSelected({...rec,month:bill.month})}><span><ReceiptText className="inline mr-1" size={16}/> {dayLabel(rec.at)}<span className="block text-xs text-[#566158]">{rec.method||'Recorded payment'}</span></span><strong>{rupee(rec.amount)}</strong></button>)}
        </article>
      })}
      {!ledger.bills.length&&<p className={card}>No recorded payments yet.</p>}
      {selected&&<div role="dialog" aria-modal="true" aria-label="Recorded receipt" className="fixed inset-0 z-40 grid place-items-center bg-black/45 p-5"><div className="w-full max-w-sm space-y-3 rounded-2xl bg-[#fffefa] p-5"><h2 className="text-lg font-semibold">StayB recorded payment</h2><p className="text-2xl font-semibold">{rupee(selected.amount)}</p><p>{monthLabel(selected.month)} · {dayLabel(selected.at)}</p><p className="text-sm">{selected.method||'Payment recorded'}{selected.reference?' · '+selected.reference:''}</p><p className="text-xs text-[#566158]">Record of payment, not a tax invoice.</p><button className={button} onClick={()=>setSelected(null)}>Close</button></div></div>}
    </section>
  </main>
}

export default function ResidentGooglePortal({pass,renderMeals,onExit,onBasic}){
  const [account,setAccount]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[page,setPage]=useState('home')
  const started=useRef(false)
  const sequence=useRef(0)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    let active=true
    async function load(){
      const id=++sequence.current
      try{
        if(!started.current){
          started.current=true
          const intent=Number(sessionStorage.getItem(intentKey))
          sessionStorage.removeItem(intentKey)
          if(pass&&intent&&Date.now()-intent<15*60*1000){
            const {error}=await supabase.rpc('stayb_resident_claim_google',{pass});if(error)throw error
          }
        }
        const {data,error}=await supabase.rpc('stayb_resident_google_home')
        if(error)throw error
        if(!active||sequence.current!==id)return
        setAccount(data);setError('')
        if(data.status!=='approved')setPage('home')
      }catch(e){if(active&&sequence.current===id){setAccount(null);setError(e.message||'Could not verify stay access.')}}
    }
    load()
    const timer=setInterval(load,15000)
    const onVisible=()=>{if(document.visibilityState==='visible')load()}
    document.addEventListener('visibilitychange',onVisible)
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible)}
  },[pass,retry])
  async function signOut(){
    setAccount(null);sessionStorage.removeItem(inviteKey);sessionStorage.removeItem(intentKey)
    try{await supabase.auth.signOut({scope:'local'})}finally{onExit()}
  }
  async function connect(){if(busy)return;setBusy(true);setError('');try{await beginResidentGoogle(true)}catch(e){setError(e.message);setBusy(false)}}
  if(account?.status==='approved'){
    if(page==='rent')return <RentHistory ledger={account} onBack={()=>setPage('home')}/>
    if(page==='meals'&&account.profile.food===true)return renderMeals({googleAccount:true,onBack:()=>setPage('home'),onSignOut:signOut})
    return <ResidentHome profile={account.profile} ledger={account} onRent={()=>setPage('rent')} onMeals={()=>setPage('meals')} onSignOut={signOut}/>
  }
  return <main className="min-h-dvh bg-[#efeadf] text-[#17221a]"><section className="mx-auto max-w-md space-y-4 px-5 py-8"><h1 className="text-3xl font-semibold">My StayB</h1><div className={card+' space-y-3'}>
    {error?<><p role="alert">{error}</p><button className="min-h-11 underline text-sm" onClick={()=>setRetry(v=>v+1)}>Retry</button></>:!account?<p role="status">Checking your StayB account…</p>:account.status==='pending'?<><h2 className="font-semibold">Waiting for StayB approval</h2><p className="text-sm text-[#566158]">Management must verify your Google account before your rent information is available. This page will update automatically.</p></>:<><h2 className="font-semibold">No linked stay</h2><p className="text-sm text-[#566158]">Open your private invite from StayB to connect your account. Checkout ends resident access.</p></>}
    {pass&&account?.status==='unlinked'&&<button type="button" className={button} disabled={busy} onClick={connect}>{busy?'Connecting…':'Connect this invite with Google'}</button>}
    {pass&&account?.status==='pending'&&onBasic&&<button type="button" className="block min-h-11 text-sm underline" onClick={onBasic}>Continue to basic portal</button>}
    <button className="inline-flex min-h-11 items-center gap-2 text-sm underline" onClick={signOut}><LogOut size={16}/>Sign out</button>
  </div></section></main>
}
