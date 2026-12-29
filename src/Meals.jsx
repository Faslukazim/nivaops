import {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Sunrise,Sun,Moon,Check} from 'lucide-react'
import {supabase} from './lib/supabase'
import {dateInIndia} from './utils/receiptDate'
import ResidentPortal,{readResidentPass} from './ResidentHome'
import ResidentGooglePortal,{ResidentLoginScreen,beginResidentGoogle} from './ResidentGoogle'
import './styles.css'

const staff=document.body.dataset.portal==='kitchen'
const times=['8:30 AM','12:30 PM','8:30 PM']
const regular='Rice, vegetable curry, thoran, rasam & pappadam'
const menu=[
 ['Idli with sambar or chutney','Tomato rice & chicken curry','Kanji, thoran, chammanthi & pappadam'],
 ['Upma & green peas curry',regular,regular+' with fish or egg'],
 ['Puttu & kadala curry',regular,'Ghee rice & chicken curry'],
 ['Idli & sambar',regular,'Chapati & egg curry'],
 ['Idiyappam & vegetable kurma',regular,'Chicken biriyani'],
 ['Upma with green peas curry or banana',regular,regular+' with prawn chammanthi'],
 ['Puttu & cherupayar curry',regular+' with omelette','Chapati & vegetable curry']
]
const rice='ചോറ്, കറി, തോരൻ, രസം, പപ്പടം'
const mal=[
 ['ഇഡ്ഡലി, സാമ്പാർ / ചട്ണി','തക്കാളി ചോറ്, ചിക്കൻ കറി','കഞ്ഞി, തോരൻ, ചമ്മന്തി, പപ്പടം'],
 ['ഉപ്പുമാവ്, ഗ്രീൻ പീസ് കറി',rice,rice+', മീൻ / മുട്ട'],
 ['പുട്ട്, കടലക്കറി',rice,'നെയ്ച്ചോറ്, ചിക്കൻ കറി'],
 ['ഇഡ്ഡലി, സാമ്പാർ',rice,'ചപ്പാത്തി, മുട്ടക്കറി'],
 ['ഇടിയപ്പം, വെജ് കുറുമ',rice,'ചിക്കൻ ബിരിയാണി'],
 ['ഉപ്പുമാവ്, ഗ്രീൻ പീസ് കറി / പഴം',rice,rice+', ചെമ്മീൻ ചമ്മന്തി'],
 ['പുട്ട്, ചെറുപയർ കറി',rice+', ഓംലെറ്റ്','ചപ്പാത്തി, വെജിറ്റബിൾ കറി']
]
const key='stayb-meals-'+document.body.dataset.portal
function getPass(){
  const secret=new URLSearchParams(location.hash.slice(1)).get('pass')
  if(secret)history.replaceState(null,'',location.pathname)
  if(secret && /^[a-f0-9]{64}$/.test(secret)) {
    sessionStorage.setItem(key,secret)
    return secret
  }
  return sessionStorage.getItem(key)
}
const offset=(d,n)=>new Date(Date.parse(d+'T00:00Z')+86400000*n).toISOString().slice(0,10)
const pill='flex items-center justify-center gap-1 rounded-xl px-3 py-3 text-sm font-semibold aria-pressed:bg-[#17221a] aria-pressed:text-white disabled:cursor-default'
const action='rounded-xl bg-[#17221a] px-4 py-3 font-semibold text-white disabled:opacity-60'
const card='rounded-[22px] border border-black/10 bg-[#fffefa] p-5 space-y-4'

function Service({log,meal,save,t,busy}){
  const items=[
    ['prepared',t('Prepared','തയ്യാറാക്കിയത്')],['served',t('Dine-in served','നേരിട്ട് വിളമ്പിയത്')],
    ...(meal===1?[['packed',t('Packed','പൊതികൾ')]]:[]),
    ['discarded',t('Discarded','കളഞ്ഞത്')],['shortage',t('Shortfall','തികയാതെ വന്നത്')]
  ]
  const [error,fail]=useState(false)
  return <details className="border-t pt-3">
    <summary className="cursor-pointer font-semibold">{log?t('Edit meal log','കണക്ക് തിരുത്തുക'):t('Log meal','കണക്ക് ചേർക്കുക')}</summary>
    <form className="mt-4 space-y-4" onSubmit={async e=>{
      e.preventDefault()
      const details=e.currentTarget.closest('details')
      const values={packed:0,...Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,Number(v)]))}
      const invalid=values.served+values.packed+values.discarded>values.prepared
      fail(invalid)
      if(!invalid && await save({meal,...values}))details.open=false
    }}>
      <p className="text-sm">{t('Use portions. Count packed lunches separately from dine-in meals.','എണ്ണം നൽകുക. പൊതികൾ നേരിട്ട് വിളമ്പിയതിൽ കൂട്ടരുത്.')}</p>
      <div className="grid grid-cols-2 gap-3">{items.map(([k,label])=><label key={k} className="text-sm">{label}
        <input className="mt-1 block w-full rounded-xl border bg-white p-3 text-base" type="number" inputMode="numeric" name={k} min="0" max="500" required defaultValue={log?.[k]??''}/>
      </label>)}</div>
      {error&&<p role="alert">{t('Served, packed and discarded cannot exceed prepared portions.','ആകെ എണ്ണം തയ്യാറാക്കിയതിലും കൂടുതലാണ്.')}</p>}
      <button disabled={busy} className={action}>{t('Save meal log','സൂക്ഷിക്കുക')}</button>
    </form>
  </details>
}

function Meals({residentPass,googleAccount=false,onBack,onSignOut}={}){
  const [pass,setPass]=useState(()=>googleAccount?'account':residentPass||getPass())
  const [ml,language]=useState(false)
  const [today,tick]=useState(()=>dateInIndia())
  const [date,pick]=useState(()=>dateInIndia())
  const [result,set]=useState(null)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [saved,mark]=useState(null)
  const seq=useRef(0)
  const t=(en,m)=>ml?m:en
  const tomorrow=offset(today,1)
  const dates=Array.from({length:7},(_,i)=>offset(today,i))
  const dishes=(ml?mal:menu)[new Date(date+'T00:00Z').getUTCDay()]
  const data=result?.date===date?result:null
  useEffect(()=>{
    function update(){
      const now=dateInIndia()
      tick(now)
      if(date<now&&!staff)pick(now)
    }
    const timer=setInterval(update,15000)
    return ()=>clearInterval(timer)
  },[date])
  useEffect(()=>{
    if(!pass)return
    let active=true
    async function read(){
      const id=seq.current
      try{
        const {data,error}=googleAccount?await supabase.rpc('stayb_resident_google_meals',{service_day:date}):await supabase.rpc('stayb_meals',{pass,kitchen:staff,service_day:date})
        if(!active||seq.current!==id)return
        if(error)throw error
        set({...data,date});fail('')
      }catch(e){if(active&&seq.current===id){set(null);fail(e.message)}}
    }
    read()
    const timer=setInterval(read,30000)
    return ()=>{active=false;clearInterval(timer)}
  },[date,pass])
  async function save(change){
    if(busy)return false
    seq.current++
    wait(true);fail('');mark(null)
    try{
      const {data,error}=googleAccount?await supabase.rpc('stayb_resident_google_meals',{service_day:date,change_data:change}):await supabase.rpc('stayb_meals',{pass,kitchen:staff,service_day:date,change_data:change})
      if(error)throw error
      set({...data,date});mark(change.meal)
      return true
    }catch(e){fail(e.message);return false}
    finally{seq.current++;wait(false)}
  }
  function changeDate(d){if(date!==d){pick(d);mark(null);fail('')}}
  const names=ml?['പ്രഭാതഭക്ഷണം','ഉച്ചഭക്ഷണം','അത്താഴം']:['Breakfast','Lunch','Dinner']
  const closed=data?.closed??(date>='2026-12-24'&&date<='2026-12-27')
  const unknown=data?.meals[0].counts?.unknown
  return <main lang={ml?'ml':'en'} className="min-h-screen bg-[#efeadf] pb-10 font-['Inter_Tight',Arial,sans-serif] text-[#17221a]">
    <header className="bg-[#0f1712] text-[#f2eee5]">
      <div className="mx-auto max-w-5xl space-y-5 px-5 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
          <img src="/stayb/logo.png" width="96" height="35" alt="StayB"/>
          <div className="flex gap-3">
            {onBack&&<button type="button" className="min-h-11 px-2 text-sm" disabled={busy} onClick={onBack}>Home</button>}
            {staff&&<button className="rounded-full border border-white/40 px-4 py-2" onClick={()=>language(!ml)}>{ml?'English':'മലയാളം'}</button>}
            {pass&&<button disabled={busy} onClick={()=>{if(onSignOut){onSignOut();return}sessionStorage.removeItem(key);setPass(null);set(null);fail('')}}>{t('Sign out','പുറത്ത് കടക്കുക')}</button>}
          </div>
        </div>
        <h1 className={staff?'text-4xl font-semibold':'text-6xl font-[Instrument_Serif,Georgia,serif]'}>{staff?t('StayB Kitchen','സ്റ്റേബി അടുക്കള'):<>My <em className="text-[#e8cd3e]">StayB</em></>}</h1>
        <p>{staff?t('Shared kitchen · StayB & StayB Elite','സ്റ്റേബി, സ്റ്റേബി എലൈറ്റ് · പൊതു അടുക്കള'):data?'Hi '+data.name+', plan your meals.':'Your weekly menu'}</p>
      </div>
    </header>
    <section className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      {!pass&&<div className={card}><strong>{t('Private access','സ്വകാര്യ പ്രവേശനം')}</strong><p>{staff?t('Ask management for your private kitchen link to see counts and record service.','ഭക്ഷണത്തിന്റെ കണക്ക് കാണാൻ മാനേജരോട് സ്വകാര്യ ലിങ്ക് ചോദിക്കുക.'):'Open the private link from your warden to skip meals or request a packed lunch.'}</p></div>}
      {error&&<p className="rounded-xl bg-white p-4" role="alert">{error==='Access expired or invalid'?t('Ask management for a new private link.','പുതിയ ലിങ്ക് ആവശ്യപ്പെടുക.'):error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{t('Meals','ഭക്ഷണം')}</h2>
        <div className="flex flex-wrap items-center gap-1">
          {[today,tomorrow].map((d,i)=><button disabled={busy} key={d} aria-pressed={date===d} className={pill} onClick={()=>changeDate(d)}>{i?t('Tomorrow','നാളെ'):t('Today','ഇന്ന്')}</button>)}
          <select aria-label="Meal date" className="rounded-xl border border-black/10 bg-[#fffefa] p-3" value={date} disabled={busy} onChange={e=>changeDate(e.target.value)}>
            {(staff?[...Array.from({length:7},(_,i)=>offset(today,i-7)),...dates]:dates).map(d=><option key={d} value={d}>{new Date(d+'T00:00Z').toLocaleDateString(ml?'ml-IN':'en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})}</option>)}
          </select>
        </div>
      </div>
      <p className="text-sm">{t('Changes close at 9 PM IST the previous evening for all three meals.','മൂന്ന് നേരത്തേക്കും തലേ ദിവസം രാത്രി 9 മണി വരെ മാറ്റാം.')}</p>
      {unknown>0&&<p className="rounded-xl bg-[#f7e593] p-4 font-semibold">{unknown} {t('residents awaiting meal plan review. They are excluded from counts.','പേരുടെ ഭക്ഷണ പദ്ധതി പരിശോധിക്കണം. അവരെ കണക്കിൽ ഉൾപ്പെടുത്തിയിട്ടില്ല.')}</p>}
      {closed?<div className={card} role="status"><h3 className="text-xl font-semibold">{t('Mess closed','മെസ്സ് അടച്ചിരിക്കുന്നു')}</h3><p>{t('Christmas holidays · 24–27 December. Meals resume on 28 December.','ക്രിസ്മസ് അവധി · ഡിസംബർ 24–27. ഡിസംബർ 28 ന് ഭക്ഷണം പുനരാരംഭിക്കും.')}</p></div>:<div className="grid items-start gap-4 lg:grid-cols-3">{dishes.map((dish,i)=>{
        const Icon=[Sunrise,Sun,Moon][i]
        const meal=data?.meals[i],c=meal?.counts,log=meal?.log
        return <article key={date+i} className={card}>
          <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold"><Icon size={19}/>{names[i]}</h3><span className="text-sm">{times[i]}</span></div>
          <p className={staff?'text-lg':'text-3xl font-[Instrument_Serif,Georgia,serif]'}>{dish}</p>
          {i===0&&<small className="block">+ {t('Black tea','കട്ടൻ ചായ')}</small>}
          {meal&&!staff&&<div className="flex flex-wrap gap-1 rounded-xl bg-black/5 p-1">
            {['eat','skip',...(i===1?['pack']:[])].map(choice=><button disabled={!meal.open||busy} key={choice} className={pill+' grow'} aria-pressed={meal.choice===choice} onClick={()=>save({meal:i,choice})}>{{eat:'Eating',skip:'Skip',pack:'Pack'}[choice]}</button>)}
          </div>}
          {c&&<>
            {date>=today&&<div className="space-y-2 rounded-xl bg-[#efeadf] p-4">
              <strong className="block text-5xl">{c.eat+c.pack}</strong>
              <p>{t('Planned portions','ആകെ ഭക്ഷണം')}</p>
              {c.short>0&&<p className="text-sm">{t('Includes','ഉൾപ്പെടെ')} {c.short} {t('short-stay guests','ഹ്രസ്വകാല അതിഥികൾ')}</p>}
              {c.short_unknown>0&&<p className="text-sm font-semibold">{c.short_unknown} {t('short-stay meal plans unconfirmed · excluded','ഹ്രസ്വകാല ഭക്ഷണ പദ്ധതി സ്ഥിരീകരിച്ചിട്ടില്ല')}</p>}
              {c.short_overdue>0&&<p className="text-sm font-semibold">{c.short_overdue} {t('short-stay checkouts pending · confirm extra meals','ഹ്രസ്വകാല ചെക്കൗട്ട് ബാക്കി · അധിക ഭക്ഷണം സ്ഥിരീകരിക്കുക')}</p>}
              <p className="text-sm">{c.eat} {t('dine-in','നേരിട്ട്')} · {c.pack} {t('packed','പൊതികൾ')} · {c.skip} {t('skipped','ഒഴിവാക്കി')}</p>
            </div>}
            {log&&<p>{t('Prepared','തയ്യാറാക്കിയത്')} {log.prepared} · {t('Served','നൽകിയത്')} {log.served+log.packed} · {t('Discarded','കളഞ്ഞത്')} {log.discarded} · {t('Left','ബാക്കി')} {log.prepared-log.served-log.packed-log.discarded} · {t('Shortfall','കുറവ്')} {log.shortage}</p>}
            {date<=today&&<Service key={JSON.stringify(log)} {...{log,meal:i,save,t,busy}}/>}
          </>}
          {meal&&<small className="flex items-center gap-2">{saved===i&&<><Check size={16}/>{t('Saved','സൂക്ഷിച്ചു')} · </>}{meal.open?t('Open for changes','മാറ്റാം'):t('Changes closed','സമയം കഴിഞ്ഞു')}</small>}
        </article>
      })}</div>}
      <p className="text-sm">{t('Menu may change with ingredient availability.','സാധനങ്ങളുടെ ലഭ്യത അനുസരിച്ച് മെനു മാറാം.')}</p>
      <footer className="text-center text-xs">StayB Hostels · Powered by NivaOps</footer>
    </section>
  </main>
}

function InviteEntry(){
  const [residentPass,setResidentPass]=useState(()=>staff?null:readResidentPass())
  return residentPass?<ResidentPortal pass={residentPass} renderMeals={props=><Meals {...props}/>} onExit={()=>{sessionStorage.removeItem(key);setResidentPass(null)}}/>:<Meals/>
}

function GoogleEntry({pilot=false}){
  const [legacy]=useState(()=>new URLSearchParams(location.hash.slice(1)).has('pass'))
  const [legacyStored]=useState(()=>!!sessionStorage.getItem(key))
  const [freshInvite]=useState(()=>new URLSearchParams(location.hash.slice(1)).has('resident'))
  const [residentPass,setResidentPass]=useState(()=>staff?null:readResidentPass())
  const [session,setSession]=useState(undefined)
  const [basic,setBasic]=useState(freshInvite)
  useEffect(()=>{
    if(staff||legacy)return
    if(!supabase){setSession(null);return}
    let active=true
    supabase.auth.getSession().then(({data})=>{if(active)setSession(data.session??null)}).catch(()=>{if(active)setSession(null)})
    const {data}=supabase.auth.onAuthStateChange((_event,value)=>{if(active)setSession(value??null)})
    return ()=>{active=false;data.subscription.unsubscribe()}
  },[legacy])
  const exit=()=>{if(basic&&session)supabase.auth.signOut({scope:'local'}).catch(()=>{});sessionStorage.removeItem(key);sessionStorage.removeItem('stayb-resident-portal');setResidentPass(null);setSession(null);setBasic(false)}
  if(staff||legacy)return <Meals/>
  if(session===undefined)return <main className="min-h-screen bg-[#efeadf] p-6 text-[#17221a]" role="status">Loading My StayB…</main>
  if(session&&(!basic||pilot)&&(!pilot||sessionStorage.getItem('stayb-google-pilot')==='1'))return <ResidentGooglePortal key={session.user.id} pass={pilot?null:residentPass} pilot={pilot} renderMeals={props=><Meals {...props}/>} onExit={exit} onBasic={pilot?undefined:()=>setBasic(true)}/>
  if(residentPass&&!pilot)return <ResidentPortal pass={residentPass} renderMeals={props=><Meals {...props}/>} onExit={exit} onGoogle={()=>beginResidentGoogle(true)}/>
  if(legacyStored&&sessionStorage.getItem(key))return <Meals/>
  return <ResidentLoginScreen pilot={pilot}/>
}

function PortalEntry(){
  const [pilot]=useState(()=>!staff&&(new URLSearchParams(location.search).has('google_test')||sessionStorage.getItem('stayb-google-pilot')==='1'))
  const [enabled,setEnabled]=useState(false)
  const [loading,setLoading]=useState(!staff)
  useEffect(()=>{
    if(staff||!supabase){setLoading(false);return}
    let active=true
    supabase.rpc('stayb_resident_google_enabled').then(({data,error})=>{if(active&&!error)setEnabled(data===true)}).catch(()=>{}).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[])
  if(staff)return <InviteEntry/>
  if(pilot)return <GoogleEntry pilot/>
  if(loading)return <main className="min-h-screen bg-[#efeadf] p-6 text-[#17221a]" role="status">Loading My StayB…</main>
  return enabled?<GoogleEntry/>:<InviteEntry/>
}
createRoot(document.getElementById('root')).render(<PortalEntry/>)
