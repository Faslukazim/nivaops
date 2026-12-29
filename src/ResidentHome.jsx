import {useEffect,useState,useRef} from 'react'
import {Home,UserRound,MapPin,BedDouble,CalendarDays,Utensils,MessageCircle,ChevronRight,LogOut} from 'lucide-react'
import {supabase} from './lib/supabase'
import ResidentWelcome from './ResidentWelcome'

const residentKey='stayb-resident-portal'
export function readResidentPass(){
  const params=new URLSearchParams(location.hash.slice(1))
  if(params.has('pass')){sessionStorage.removeItem(residentKey);return null}
  const value=params.get('resident')
  if(value!==null){
    history.replaceState(null,'',location.pathname+location.search)
    if(/^[a-f0-9]{64}$/.test(value)){sessionStorage.setItem(residentKey,value);return value}
    sessionStorage.removeItem(residentKey);return null
  }
  return sessionStorage.getItem(residentKey)
}

const card='rounded-2xl border border-[#dcded4] bg-[#fffefa] p-4'
const support='https://wa.me/919633310117?text='+encodeURIComponent('Hi StayB, I need help with my stay.')

export function ResidentHome({profile,pass,googleAccount=false,onMeals,onSignOut,onGoogle,onRent,ledger}){
  const [connecting,setConnecting]=useState(false),[connectError,setConnectError]=useState('')
  async function connect(){if(connecting||!onGoogle)return;setConnecting(true);setConnectError('');try{await onGoogle()}catch{setConnectError('Unable to connect Google. Please try again.');setConnecting(false)}}
  const first=profile.name?.trim().split(/\s+/)[0]||'there'
  const details=[
    [MapPin,'Property',profile.building],
    [BedDouble,'Room & bed',profile.room+' · Bed '+profile.bed],
    [CalendarDays,'Joined',new Date(profile.joined+'T12:00:00Z').toLocaleDateString('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'})]
  ]
  return <main className="min-h-dvh bg-[#efeadf] text-[#17221a] font-['Inter_Tight',Arial,sans-serif] pb-8">
    <header className="bg-[#0f1712] text-[#f2eee5]"><div className="mx-auto max-w-md px-5 pt-5 pb-7">
      <div className="flex items-center justify-between gap-3 border-b border-white/15 pb-4">
        <img src="/stayb/logo.png" width="96" height="35" alt="StayB"/>
        <button type="button" onClick={onSignOut} className="inline-flex min-h-11 items-center gap-2 text-sm"><LogOut size={16} aria-hidden="true"/>Sign out</button>
      </div>
      <p className="mt-5 text-sm text-[#d7dac6]">My StayB</p>
      <h1 className="mt-1 font-['Instrument_Serif',Georgia,serif] text-4xl leading-tight">Hi, {first}.</h1>
      <p className="mt-2 text-sm text-[#d7dac6]">Your stay, all in one place.</p>
    </div></header>
    <section className="mx-auto max-w-md space-y-4 px-4 py-5">
      <div className={card}>
        <div className="flex items-center gap-3 pb-4">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#efeadf]"><UserRound size={23} strokeWidth={1.6} aria-hidden="true"/></div>
          <div className="min-w-0"><p className="break-words font-semibold">{profile.name}</p><p className="text-xs font-medium text-[#42684c]">{profile.test?'Test profile · no real bed assigned':'Active resident'}</p></div>
        </div>
        <dl className="divide-y divide-[#e6e4db]">{details.map(([Icon,label,value])=><div key={label} className="flex items-center justify-between gap-3 py-3">
          <dt className="flex items-center gap-2 text-sm text-[#566158]"><Icon size={17} strokeWidth={1.6} aria-hidden="true"/>{label}</dt><dd className="min-w-0 break-words text-right text-sm font-semibold">{value}</dd>
        </div>)}</dl>
      </div>
      {profile.food===true&&<button type="button" onClick={onMeals} className={card+' flex min-h-16 w-full items-center gap-3 text-left'}>
        <Utensils size={23} strokeWidth={1.6} aria-hidden="true"/><span className="flex-1"><strong className="block">Meals</strong><span className="text-xs text-[#566158]">Menu, skip or pack</span></span><ChevronRight size={19} aria-hidden="true"/>
      </button>}
      {profile.test!==true&&onGoogle&&<div className={card}><button type="button" disabled={connecting} onClick={connect} className="min-h-11 w-full rounded-xl border border-[#dcded4] px-3 text-sm font-semibold">{connecting?'Connecting…':'Connect with Google'}</button>{connectError&&<p role="alert" className="mt-2 text-sm">{connectError}</p>}</div>}
      {googleAccount&&ledger?.rentAvailable!==true&&<p className={card+' text-sm text-[#566158]'}>Rent & receipts are not available yet. Contact StayB for payment details.</p>}
      {googleAccount&&ledger?.rentAvailable===true&&onRent&&<button type="button" onClick={onRent} className={card+' flex min-h-16 w-full items-center gap-3 text-left'}><strong className="flex-1">Rent & receipts</strong><ChevronRight size={19} aria-hidden="true"/></button>}
      {profile.test!==true&&(pass||googleAccount)&&<ResidentWelcome key={[googleAccount?'account':'pass',profile.building,profile.room,profile.bed].join('|')} pass={pass} googleAccount={googleAccount}/>}
      <a href={support} className={card+' flex min-h-16 items-center gap-3'}><MessageCircle size={23} strokeWidth={1.6} aria-hidden="true"/><span className="flex-1"><strong className="block">StayB support</strong><span className="text-xs text-[#566158]">+91 96333 10117 · WhatsApp</span></span><ChevronRight size={19} aria-hidden="true"/></a>
      <p className="text-center text-xs text-[#566158]">StayB Hostels · Powered by NivaOps</p>
    </section>
  </main>
}

export default function ResidentPortal({pass,renderMeals,onExit,onGoogle}){
  const [profile,setProfile]=useState(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [page,setPage]=useState('home')
  const generation=useRef(0)
  useEffect(()=>{
    let active=true
    async function refresh(){
      const current=++generation.current
      try{
        const {data,error}=await supabase.rpc('stayb_resident_home',{pass})
        if(error)throw error
        if(!active||current!==generation.current)return
        setProfile(data);setError('');if(data.food!==true)setPage('home')
      }catch(err){
        if(!active||current!==generation.current)return
        // Never leave resident details visible after a failed/expired access check.
        setProfile(null);setError(err.message==='Access expired or invalid'?'Your stay access has ended or expired. Ask StayB if you need a new link.':'Unable to verify your access. Please try again.')
      }finally{if(active&&current===generation.current)setLoading(false)}
    }
    refresh()
    const timer=setInterval(refresh,15000)
    const onVisible=()=>{if(document.visibilityState==='visible')refresh()}
    document.addEventListener('visibilitychange',onVisible)
    return ()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible)}
  },[pass])
  function signOut(){sessionStorage.removeItem(residentKey);setProfile(null);onExit()}
  if(!profile)return <main className="min-h-dvh bg-[#efeadf] text-[#17221a]"><section className="mx-auto max-w-md space-y-4 px-5 py-8">
    <img src="/stayb/logo.png" width="96" height="35" alt="StayB" className="rounded bg-[#0f1712] p-2"/>
    <h1 className="text-3xl font-semibold">My StayB</h1>
    <div className={card}>{loading?<p role="status">Checking your stay…</p>:<><p role="alert">{error}</p><a className="mt-4 block min-h-11 text-sm font-semibold underline" href={support}>Contact StayB</a><button type="button" className="min-h-11 text-sm underline" onClick={signOut}>Sign out</button></>}</div>
  </section></main>
  if(page==='meals'&&profile.food===true)return renderMeals({residentPass:pass,onBack:()=>setPage('home'),onSignOut:signOut})
  return <ResidentHome profile={profile} pass={pass} onGoogle={onGoogle} onMeals={()=>setPage('meals')} onSignOut={signOut}/>
}
