import { useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { dateInIndia } from './utils/receiptDate'
import { amount, formatShortStayTime } from './ShortStayAdmission'

const rates = { nonac: { without:350, with:450 }, ac: { without:450, with:550 } }
const day = 86400000
const field = 'mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] p-3 text-base text-[#f8f6ef]'
const button = 'inline-flex w-full justify-center rounded-full bg-[#e8cd3e] px-4 py-4 font-semibold text-[#121914] disabled:opacity-50'
const publicWhatsApp = '919633310117'
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const dayStamp = (value) => {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return NaN
  const result=Date.parse(value+'T00:00Z')
  return Number.isFinite(result)&&new Date(result).toISOString().slice(0,10)===value?result:NaN
}
const daysAfter = (value,days) => new Date(dayStamp(value)+days*day).toISOString().slice(0,10)
const rateText = (room, food) => (room==='ac'?'AC':'Non-AC') + (food==='with'?' · With food':' · Without food')
export const isShortStayRequest = row => row.details?.flow==='short_stay_request_v2'

export function getShortStayPrice(room,food,arrival,checkout) {
  if(!Object.hasOwn(rates,room)||!Object.hasOwn(rates[room],food))return null
  const nights=(dayStamp(checkout)-dayStamp(arrival))/day
  if(!Number.isInteger(nights)||nights<1||nights>7)return null
  const rate=rates[room][food]
  return {nights,rate,base:nights*rate}
}

export function makeShortStayRequest(form,today) {
  const resident=String(form.name||'').trim()
  const mobile=String(form.phone||'').replace(/[\s()-]/g,'').replace(/^\+91/,'')
  const {room,food,arrival,checkout}=form
  const price=getShortStayPrice(room,food,arrival,checkout)
  if(!price||arrival<today||arrival>daysAfter(today,7))throw Error('Choose check-in within 7 days and a stay of 1 to 7 nights.')
  if(resident.length<2||resident.length>100||!/^[6-9]\d{9}$/.test(mobile))throw Error('Enter your name and a valid Indian WhatsApp number.')
  if(form.early&&(!timePattern.test(form.earlyTime)||form.earlyTime>='11:00'))throw Error('Choose an early check-in time before 11 a.m.')
  if(form.late&&(!timePattern.test(form.lateTime)||form.lateTime<='11:00'))throw Error('Choose a late checkout time after 11 a.m.')
  return {kind:room==='ac'?'ac':'standard',joining:arrival,resident,mobile,info:{
    flow:'short_stay_request_v2',accepted:true,room,food,checkout,early:form.early?form.earlyTime:null,late:form.late?form.lateTime:null,
    rate:price.rate,base:price.base,nights:price.nights,
  }}
}

export function describeShortStayRequest(arrival,info) {
  const price=getShortStayPrice(info.room,info.food,arrival,info.checkout)
  if(!price)return null
  const early=timePattern.test(info.early||'')&&info.early<'11:00'?info.early:null
  const late=timePattern.test(info.late||'')&&info.late>'11:00'?info.late:null
  return {price,early,late,type:rateText(info.room,info.food),
    checkIn:formatShortStayTime(arrival+'T'+(early||'11:00')),
    checkOut:formatShortStayTime(info.checkout+'T'+(late||'11:00'))}
}

export function shortStayWhatsApp(payload) {
  const request=describeShortStayRequest(payload.joining,payload.info)
  const lines=['Hi StayB! I submitted a short-stay request.',
    'Name: '+payload.resident,
    request.type,
    'Check-in: '+request.checkIn+' IST'+(request.early?' (early requested)':''),
    'Checkout: '+request.checkOut+' IST'+(request.late?' (late requested)':''),
    'Base price: '+amount(request.price.base)+' for '+request.price.nights+(request.price.nights===1?' night':' nights'),
    'Please confirm availability'+(request.early||request.late?', any timing charges,':'')+' and payment details.'
  ]
  return 'https://wa.me/'+publicWhatsApp+'?text='+encodeURIComponent(lines.join('\n'))
}

export default function ShortStayRequest() {
  const today=dateInIndia()
  const [form,setForm]=useState(()=>({room:'nonac',food:'without',arrival:today,checkout:daysAfter(today,1),early:false,late:false,earlyTime:'',lateTime:'',name:'',phone:''}))
  const [error,setError]=useState('')
  const [sent,setSent]=useState('')
  const [busy,setBusy]=useState(false)
  const posting=useRef(false)
  const price=getShortStayPrice(form.room,form.food,form.arrival,form.checkout)
  const change=(key,value)=>setForm(prev=>({
    ...prev,[key]:value,...(key==='arrival'&&value&&(!prev.checkout||prev.checkout<=value||prev.checkout>daysAfter(value,7))?{checkout:daysAfter(value,1)}:{})
  }))
  async function submit(event){
    event.preventDefault()
    if(posting.current||sent)return
    setError('')
    let payload
    try{payload=makeShortStayRequest(form,dateInIndia())}
    catch(err){setError(err.message);return}
    posting.current=true;setBusy(true)
    try{
      const {error:failure}=await supabase.rpc('stayb_request',payload)
      if(failure){
        if(failure.code==='23505')setError('There’s already an open request for this number and date. Please message StayB to follow up.')
        else throw failure
        return
      }
      const url=shortStayWhatsApp(payload)
      setSent(url)
      try { window.location.assign(url) } catch { /* The saved confirmation has a manual WhatsApp link. */ }
    }catch{setError('Could not save the request. Try again or message StayB on WhatsApp.')}
    finally{posting.current=false;setBusy(false)}
  }
  return <main className="min-h-screen bg-[#121914] font-['Inter_Tight',Arial,sans-serif] text-[#f8f6ef] [color-scheme:dark]">
    <header className="border-b border-white/15">
      <div className="mx-auto max-w-xl px-5 py-5"><a href="https://staybhostels.in"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></a></div>
    </header>
    <section className="mx-auto max-w-xl px-5 py-8 sm:py-12">
      <p className="text-xs uppercase tracking-[0.14em] text-[#d7dac6]">StayB · Kakkanad · Four sharing</p>
      <h1 className="mt-2 font-['Instrument_Serif',Georgia,serif] text-5xl leading-none sm:text-6xl">Book a short stay</h1>
      {sent ? <div className="mt-6 rounded-2xl border border-[#5b614d] p-5" role="status">
        <h2 className="text-xl font-semibold">Request received</h2>
        <p className="mb-4 mt-2 text-sm">Send the prepared message on WhatsApp. StayB will confirm availability and tell you how to pay. No bed is reserved yet.</p>
        <a className={button} href={sent}>Continue on WhatsApp</a>
      </div> : <form onSubmit={submit} className="mt-5 space-y-5">
        <p className="text-sm text-[#d7dac6]">Check-in from 11 a.m. · Checkout by 11 a.m. (IST)</p>
        <fieldset className="space-y-2">
          <legend className="mb-2 font-semibold">Price per night</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(rates).flatMap(([room,options])=>Object.entries(options).map(([food,rate])=><label key={room+food} className="flex min-h-20 min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-[#5b614d] p-3 has-[:checked]:border-[#e8cd3e]">
              <input className="mt-1 shrink-0 accent-[#e8cd3e]" type="radio" name="plan" checked={form.room===room&&form.food===food} onChange={()=>setForm(prev=>({...prev,room,food}))}/>
              <span className="text-sm"><strong className="block">{room==='ac'?'AC':'Non-AC'} · {amount(rate)}</strong>{food==='with'?'With food':'Without food'}</span>
            </label>))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block min-w-0 text-sm font-semibold">Check-in date
            <input className={field} type="date" min={today} max={daysAfter(today,7)} value={form.arrival} onChange={e=>change('arrival',e.target.value)} required/>
          </label>
          <label className="block min-w-0 text-sm font-semibold">Checkout date
            <input className={field} type="date" min={form.arrival?daysAfter(form.arrival,1):daysAfter(today,1)} max={form.arrival?daysAfter(form.arrival,7):undefined} value={form.checkout} onChange={e=>change('checkout',e.target.value)} required/>
          </label>
        </div>
        <p className="text-xs text-[#d7dac6]">Request a check-in within the next 7 days. For later dates, ask on WhatsApp.</p>
        <div className="space-y-2 text-sm">
          <label className="flex min-h-9 items-center gap-3"><input type="checkbox" className="accent-[#e8cd3e]" checked={form.early} onChange={e=>change('early',e.target.checked)}/>Request early check-in</label>
          {form.early&&<label className="block font-semibold">Requested check-in time (IST)<input className={field} type="time" max="10:59" value={form.earlyTime} onChange={e=>change('earlyTime',e.target.value)} required/></label>}
          <label className="flex min-h-9 items-center gap-3"><input type="checkbox" className="accent-[#e8cd3e]" checked={form.late} onChange={e=>change('late',e.target.checked)}/>Request late checkout</label>
          {form.late&&<label className="block font-semibold">Requested checkout time (IST)<input className={field} type="time" min="11:01" value={form.lateTime} onChange={e=>change('lateTime',e.target.value)} required/></label>}
          {(form.early||form.late)&&<p className="text-[#d7dac6]">StayB will confirm these times and any extra charge on WhatsApp before payment.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">Full name<input className={field} autoComplete="name" minLength={2} maxLength={100} value={form.name} onChange={e=>change('name',e.target.value)} required/></label>
          <label className="block text-sm font-semibold">WhatsApp number<input className={field} type="tel" autoComplete="tel" maxLength={22} value={form.phone} onChange={e=>change('phone',e.target.value)} required/></label>
        </div>
        {price&&<div className="flex justify-between gap-3 rounded-xl border border-[#5b614d] p-3" aria-live="polite"><span>Base price · {price.nights} {price.nights===1?'night':'nights'}</span><strong>{amount(price.base)}</strong></div>}
        <p className="text-sm text-[#d7dac6]">We use your details to reply about this stay. You’ll continue on WhatsApp to confirm availability and arrange payment.</p>
        {error&&<p role="alert" className="text-sm text-[#ffb4a9]">{error}</p>}
        <button className={button} type="submit" disabled={busy||!price}>{busy?'Saving…':'Submit & continue to WhatsApp'}</button>
      </form>}
    </section>
  </main>
}
