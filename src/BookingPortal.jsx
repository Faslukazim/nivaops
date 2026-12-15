import { useEffect, useState } from 'react'
import { CalendarDays, MessageCircle, Check, ArrowRight, Snowflake, Fan } from 'lucide-react'
import { supabase } from './lib/supabase'
import { dateInIndia } from './utils/receiptDate'

const plans = {
  standard: ['StayB', 'Non-AC', 7500],
  elite: ['StayB Elite', 'Non-AC', 7500],
  ac: ['StayB Elite', 'AC', 9000],
}
const money = n => '₹' + n.toLocaleString('en-IN')
const card = 'rounded-[22px] border border-black/10 bg-[#f6f3ec] p-5 sm:p-7 space-y-4'
const button = 'rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white disabled:opacity-50'
const input = 'mt-1 w-full rounded-xl border border-black/20 bg-white p-3 text-base'
const fields = ['Full name','Mobile','Email','Permanent address','Emergency contact','Emergency phone','Relationship','Work or study','Company or institute','Job title or course','Office phone']
const link = new URLSearchParams(location.search)
const today = dateInIndia()
const dates = Array.from({length:8},(_,i)=>dateInIndia(new Date(Date.parse(today+'T00:00Z')+86400000*i)))
const pretty = d => new Date(d+'T00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})

export default function BookingPortal(){
  const [spots,setSpots]=useState(null)
  const [kind,select]=useState(link.get('plan') || '')
  const [day,pick]=useState(dates.includes(link.get('arrival')) ? link.get('arrival') : today)
  const [step,go]=useState(0)
  const [data,setData]=useState({})
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  useEffect(()=>{
    if(!supabase){fail('Booking service unavailable.');return}
    supabase.rpc('stayb_openings').then(({data,error})=>{
      if(error) return fail('Could not check openings. Refresh to retry.')
      setSpots(Object.fromEntries(data.map(row=>[row.plan,row.spots])))
    })
  },[])
  const available=Number(spots?.[kind])>0
  const rent=available ? plans[kind][2] : 0
  const advance=day===today ? rent : rent/2
  function move(i){go(i);window.scrollTo(0,0)}
  async function submit(e){
    e.preventDefault()
    if(!available || busy) return
    if(step<2){move(step+1);return}
    if(dateInIndia()!==today) return fail('The date changed. Reload to check the new amount.')
    setBusy(true)
    try{
      const {'Full name':resident,Mobile:mobile,...info}=data
      const {error}=await supabase.rpc('stayb_request',{kind,joining:day,resident,mobile,info:{...info,accepted:true}})
      if(error) throw error
      setData({})
      move(3)
    }catch{fail('Unable to submit. Refresh to check availability or contact StayB.')}
    finally{setBusy(false)}
  }
  return <main className="min-h-screen bg-[#efeadf] font-['Inter_Tight',Arial,sans-serif] text-[#17221a]">
    <header className="bg-[#0f1712] text-[#f2eee5]">
      <div className="mx-auto max-w-6xl px-5 sm:px-10">
        <div className="flex items-center justify-between border-b border-white/15 py-5">
          <a href="https://staybhostels.in"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></a>
          <a href="https://staybhostels.in" className="text-sm hover:underline">Visit website ↗</a>
        </div>
        <div className="flex items-center justify-between gap-4 py-6 sm:py-9">
          <div>
            <p className="mb-3 flex items-center gap-2 text-[11px] uppercase tracking-[0.16em]"><span className="h-2 w-2 rounded-full bg-[#e8cd3e]"/>Kakkanad · Kochi</p>
            <h1 className="font-['Instrument_Serif',Georgia,serif] text-[clamp(2.75rem,6vw,5.5rem)] font-normal leading-none tracking-tight">
              {['Choose your','Admission','Review your','Request'][step]} <em className="text-[#e8cd3e]">{['stay','details','request','received'][step]}.</em>
            </h1>
          </div>
          <img className="h-28 w-24 rounded-t-full object-cover sm:h-40 sm:w-64 sm:rounded-xl" src="/stayb/room.webp" alt="A room at StayB"/>
        </div>
      </div>
    </header>
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-10 sm:py-9">
      {step<3 && <ol className="mb-6 flex gap-4 text-sm sm:gap-8">{['Stay','Details','Review'].map((label,i)=>
        <li key={label} aria-current={step===i?'step':undefined} className="flex items-center gap-2 aria-[current=step]:font-semibold">
          <span className={i<=step?'rounded-full bg-[#17221a] px-2.5 py-1 text-xs text-white':'rounded-full border border-black/30 px-2.5 py-1 text-xs'}>{i<step?'✓':i+1}</span>{label}
        </li>)}</ol>}
      {step===3 ? <section className={card}><Check className="text-[#17221a]"/>StayB will contact you about your request for {pretty(day)}. Your bed is only confirmed after staff allocation and payment verification.</section> :
      <form onSubmit={submit} className="grid items-start gap-5 md:grid-cols-[1.5fr_1fr]">
        <section className={card}>
          {step===0 && <>
            <h2 className="flex gap-2 font-bold"><CalendarDays size={20}/>Move-in date</h2>
            <div className="grid grid-cols-4 gap-2">{dates.map((d,i)=><button type="button" key={d} aria-pressed={day===d} onClick={()=>pick(d)} className="rounded-xl border py-3 text-xs aria-pressed:border-emerald-600 aria-pressed:bg-[#e8cd3e]/30">
              {i?pretty(d).slice(0,3):'Today'}<strong className="block">{pretty(d).slice(3).replace(',','')}</strong></button>)}</div>
            <h2 className="font-bold">One bed · Four sharing · Food included</h2>
            {Object.entries(plans).map(([key,[name,type,price]])=><button key={key} type="button" disabled={!spots?.[key]} aria-pressed={key===kind && available} onClick={()=>select(key)} className="flex w-full items-center gap-2 rounded-2xl border p-3 text-left disabled:opacity-60 aria-pressed:border-[#17221a] aria-pressed:bg-[#e8cd3e]/30">
              {key==='ac'?<Snowflake/>:<Fan/>}<span className="flex-1 font-semibold">{name} · {type}<small className="block font-normal">{spots ? spots[key] ? spots[key]+' available' : 'Full' : 'Checking…'}</small></span>
              <strong>{money(price)}<small className="block text-right">/ month</small></strong></button>)}
            <p>Each resident applies and pays separately. Staff assign rooms and beds.</p>
          </>}
          {step===1 && <><p>StayB staff use these details to process your admission. Provide photo and ID directly to staff.</p>
            {fields.map((f,i)=><label key={f} className="block text-sm font-semibold">{f}{i>=8?' (optional)':''}
              <input required={i<8} maxLength={i===3?300:100} pattern={i===1?'[6-9][0-9]{9}':i===5?'[0-9]{10}':undefined} placeholder={i===1?'10-digit Indian number':''} minLength={i===0?2:1} type={i===2?'email':[1,5,10].includes(i)?'tel':'text'} value={data[f]||''} onChange={e=>setData({...data,[f]:e.target.value})} className={input}/></label>)}</>}
          {step===2 && <>
            {fields.filter(f=>data[f]).map(f=><div key={f} className="break-words"><small>{f}</small><p>{data[f]}</p></div>)}
            <p>Monthly rent follows your admission date. Give 14 days’ notice to receive the ₹500 deposit back. Management reviews booking refunds individually.</p>
            <label className="block"><input type="checkbox" required/> I agree to these terms and consent to StayB processing my admission details.</label>
          </>}
        </section>
        <aside className="space-y-4 rounded-[22px] bg-[#141e17] p-6 text-[#f2eee5] md:sticky md:top-5">
          <p className="border-b border-white/20 pb-4 text-xs uppercase tracking-[0.18em] text-[#e8cd3e]">Your stay</p>
          {!available && <p>Select a room type to see your booking amount.</p>}
          {available && <><strong className="block">{plans[kind].slice(0,2).join(' · ')} · {pretty(day)}</strong>
            <p>{day===today?'Full rent':'Half rent'} {money(advance)}<br/>Deposit ₹500 · Admission ₹500</p>
            <div>Pay after approval<strong className="block text-4xl">{money(advance+1000)}</strong></div>
            <p>{money(rent-advance)} remaining at check-in</p></>}
          <p className="text-sm">A request does not hold a bed or collect payment. Submit once per mobile number and date.</p>
          {error && <p role="alert">{error}</p>}
          <button className="flex w-full justify-center gap-2 rounded-full bg-[#e8cd3e] px-4 py-4 font-semibold text-[#0f1712] hover:bg-[#f0dc73] disabled:opacity-50" disabled={busy||!available}>{['Continue','Review','Send request'][step]}<ArrowRight/></button>
          {step>0 && <button type="button" disabled={busy} onClick={()=>move(step-1)}>Back</button>}
        </aside>
      </form>}
    </div>
    <footer className="pb-7 text-center text-xs text-[#17221a]/70">StayB Hostels · Powered by NivaOps</footer>
  </main>
}

function ShareBooking({standard}){
  const [selection, setSelection] = useState('ac')
  const plan = standard ? 'standard' : selection
  const [property, type, rent] = plans[plan]
  const message = [
    'Hi! Here are the booking details for *' + property + '*.',
    type + ' · Four sharing · Food included',
    'Monthly rent ' + money(rent),
    '',
    'For a future move-in, pay ' + money(rent / 2 + 1000) + ' after approval and ' + money(rent / 2) + ' at check-in.',
    'For same-day admission, pay ' + money(rent + 1000) + ' in full.',
    'Both totals include a ₹500 security deposit and a ₹500 admission fee.',
    '',
    'Choose a move-in date up to 7 days ahead and submit your request here 👇',
    'https://book.staybhostels.in/?plan=' + plan,
    '',
    'Please wait for staff approval before paying. Your bed is confirmed after payment verification.',
  ].join('\n')

  return <div className="mt-4 flex flex-wrap items-center gap-2">
    {standard ? <span className="text-sm font-medium">StayB · Non-AC</span> :
      <select aria-label="Room type to share" value={selection} onChange={e=>setSelection(e.target.value)}
        className="min-h-11 rounded-xl border bg-white px-3 text-base">
        {['ac','elite'].map(key=><option key={key} value={key}>StayB Elite · {plans[key][1]}</option>)}
      </select>}
    <a href={'https://wa.me/?text=' + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
      <MessageCircle size={18} aria-hidden="true"/>Share booking on WhatsApp
    </a>
  </div>
}

export function Requests({propertyId,onOpen}){
  const [rows,setRows]=useState([])
  const [message,notify]=useState('')
  const [version,reload]=useState(0)
  const standard=propertyId==='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'
  const enabled=standard||propertyId==='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'
  useEffect(()=>{
    if(!enabled||!supabase)return
    let active=true
    supabase.from('stayb_requests').select('*').eq('property_id',propertyId).eq('closed',false).order('created_at',{ascending:false}).then(({data,error})=>{
      if(!active)return
      if(error)notify('Unable to load requests.')
      else setRows(data)
    })
    return ()=>{active=false}
  },[propertyId,version,enabled])
  if(!enabled)return null
  return <details className="rounded-2xl border bg-white p-4">
    <summary className="cursor-pointer font-semibold">Booking requests · {rows.length}</summary>
    <div className="mt-3 flex flex-wrap gap-3 text-sm text-emerald-800">
      <button onClick={()=>{notify('');reload(version+1)}}>Refresh</button>
    </div>
    <ShareBooking standard={standard}/>
    <p role="status">{message}</p>
    {rows.map(r=><details className="mt-3 break-words border-t pt-3" key={r.id}>
      <summary className="cursor-pointer">{r.full_name} · {r.arrival} · {plans[r.plan][1]}</summary>
      <p>{r.phone}</p>
      {fields.slice(2).map(f=>r.details[f] && <p key={f}>{f} · {String(r.details[f])}</p>)}
      <div className="mt-3 flex gap-4"><button className={button} onClick={()=>onOpen(r)}>Allocate bed</button>
      <button onClick={async()=>{
        const {error}=await supabase.from('stayb_requests').update({closed:true}).eq('id',r.id)
        if(error)notify('Unable to archive request.')
        else reload(version+1)
      }}>Archive</button></div>
    </details>)}
  </details>
}
