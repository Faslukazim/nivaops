import { useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import './shortStayRequest.css'
import { dateInIndia } from './utils/receiptDate'
import { amount, formatShortStayTime } from './ShortStayAdmission'

const rates = { nonac: { without:350, with:450 }, ac: { without:450, with:550 } }
const day = 86400000
const field = 'mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] p-3 text-base text-[#f8f6ef]'
const timingField = field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left'
const checkInTime = '10:00'
const checkoutTime = '11:00'
const requestVersion = 'short_stay_request_v3'
const priorVersion = 'short_stay_request_v2'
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
export const isShortStayRequest = row => [priorVersion,requestVersion].includes(row.details?.flow)

export function getShortStayPrice(room,food,arrival,checkout) {
  if(!Object.hasOwn(rates,room)||!Object.hasOwn(rates[room],food))return null
  const nights=(dayStamp(checkout)-dayStamp(arrival))/day
  if(!Number.isInteger(nights)||nights<1||nights>7)return null
  const rate=rates[room][food]
  return {nights,rate,base:nights*rate}
}

export function getShortStayEstimate(price,early,late) {
  if(!price)return null
  const extraNights=Number(Boolean(early))+Number(Boolean(late))
  return {...price,extraNights,total:price.base+extraNights*price.rate}
}

export function makeShortStayRequest(form,today) {
  const resident=String(form.name||'').trim()
  const mobile=String(form.phone||'').replace(/[\s()-]/g,'').replace(/^\+91/,'')
  const {room,food,arrival,checkout}=form
  const price=getShortStayPrice(room,food,arrival,checkout)
  if(!price||arrival<today||arrival>daysAfter(today,7))throw Error('Choose check-in within 7 days and a stay of 1 to 7 nights.')
  if(resident.length<2||resident.length>100||!/^[6-9]\d{9}$/.test(mobile))throw Error('Enter your name and a valid Indian WhatsApp number.')
  if(form.early&&(!timePattern.test(form.earlyTime)||form.earlyTime>=checkInTime))throw Error('Early check-in must be before 10 a.m.')
  if(form.late&&(!timePattern.test(form.lateTime)||form.lateTime<=checkoutTime))throw Error('Late checkout must be after 11 a.m.')
  const estimate=getShortStayEstimate(price,form.early,form.late)
  return {kind:room==='ac'?'ac':'standard',joining:arrival,resident,mobile,info:{
    flow:requestVersion,accepted:true,room,food,checkout,early:form.early?form.earlyTime:null,late:form.late?form.lateTime:null,
    rate:price.rate,base:price.base,nights:price.nights,extraNights:estimate.extraNights,estimatedTotal:estimate.total,
  }}
}

export function describeShortStayRequest(arrival,info) {
  const price=getShortStayPrice(info.room,info.food,arrival,info.checkout)
  if(!price)return null
  const historical=info.flow===priorVersion
  const standardIn=historical?'11:00':checkInTime
  const early=timePattern.test(info.early||'')&&info.early<standardIn?info.early:null
  const late=timePattern.test(info.late||'')&&info.late>checkoutTime?info.late:null
  return {price,early,late,historical,type:rateText(info.room,info.food),
    estimate:historical?null:getShortStayEstimate(price,early,late),
    checkIn:formatShortStayTime(arrival+'T'+(early||standardIn)),
    checkOut:formatShortStayTime(info.checkout+'T'+(late||checkoutTime))}
}

export function shortStayWhatsApp(payload) {
  const request=describeShortStayRequest(payload.joining,payload.info)
  const lines=['Hi StayB! I submitted a short-stay request.',
    'Name: '+payload.resident,
    request.type,
    'Check-in: '+request.checkIn+' IST'+(request.early?' (early requested)':''),
    'Checkout: '+request.checkOut+' IST'+(request.late?' (late requested)':''),
    (request.estimate?'Estimated total: '+amount(request.estimate.total):'Base price: '+amount(request.price.base))+
      ' for '+request.price.nights+(request.price.nights===1?' night':' nights')+
      (request.estimate?.extraNights?' + '+request.estimate.extraNights+' timing '+(request.estimate.extraNights===1?'extra':'extras'):''),
    'Please confirm availability, the final total, and payment details.'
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
  const estimate=getShortStayEstimate(price,form.early,form.late)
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
  return <main className="stayb-short-request min-h-screen w-full min-w-0 overflow-x-clip bg-[#121914] font-['Inter_Tight',Arial,sans-serif] text-[#f8f6ef] [color-scheme:dark]">
    <header className="border-b border-white/15">
      <div className="mx-auto max-w-xl px-5 py-5"><a href="https://staybhostels.in"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></a></div>
    </header>
    <section className="mx-auto box-border w-full min-w-0 max-w-xl px-4 py-6 sm:px-5 sm:py-10">
      <h1 className="font-['Instrument_Serif',Georgia,serif] text-4xl leading-none sm:text-6xl">Book a short stay</h1>
      {sent ? <div className="mt-6 rounded-2xl border border-[#5b614d] p-5" role="status">
        <h2 className="text-xl font-semibold">Request received</h2>
        <p className="mb-4 mt-2 text-sm">Send the prepared message on WhatsApp. StayB will confirm availability and tell you how to pay. No bed is reserved yet.</p>
        <a className={button} href={sent}>Continue on WhatsApp</a>
      </div> : <form onSubmit={submit} className="mt-4 space-y-4">
        <p className="text-sm text-[#d7dac6]">Check-in from 10 a.m. · Checkout by 11 a.m. (IST)</p>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Per night · Four sharing</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(rates).flatMap(([room,options])=>Object.entries(options).map(([food,rate])=><label key={room+food} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-xl border border-[#5b614d] p-2.5 has-[:checked]:border-[#e8cd3e]">
              <input className="mt-1 shrink-0 accent-[#e8cd3e]" type="radio" name="plan" checked={form.room===room&&form.food===food} onChange={()=>setForm(prev=>({...prev,room,food}))}/>
              <span className="text-sm"><strong className="block">{room==='ac'?'AC':'Non-AC'} · {amount(rate)}</strong>{food==='with'?'With food':'Without food'}</span>
            </label>))}
          </div>
        </fieldset>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <label className="block min-w-0 text-sm font-semibold">Check-in date
            <input className={timingField} type="date" min={today} max={daysAfter(today,7)} value={form.arrival} onChange={e=>change('arrival',e.target.value)} required/>
          </label>
          <label className="block min-w-0 text-sm font-semibold">Checkout date
            <input className={timingField} type="date" min={form.arrival?daysAfter(form.arrival,1):daysAfter(today,1)} max={form.arrival?daysAfter(form.arrival,7):undefined} value={form.checkout} onChange={e=>change('checkout',e.target.value)} required/>
          </label>
        </div>
        <div className="min-w-0 space-y-1 text-sm">
          <label className="flex min-h-9 items-center gap-3"><input type="checkbox" className="accent-[#e8cd3e]" checked={form.early} onChange={e=>change('early',e.target.checked)}/>Request early check-in</label>
          {form.early&&<label className="block font-semibold">Requested check-in time (IST)<input className={timingField} type="time" max="09:59" value={form.earlyTime} onChange={e=>change('earlyTime',e.target.value)} required/></label>}
          <label className="flex min-h-9 items-center gap-3"><input type="checkbox" className="accent-[#e8cd3e]" checked={form.late} onChange={e=>change('late',e.target.checked)}/>Request late checkout</label>
          {form.late&&<label className="block font-semibold">Requested checkout time (IST)<input className={timingField} type="time" min="11:01" value={form.lateTime} onChange={e=>change('lateTime',e.target.value)} required/></label>}
          <p className="text-xs text-[#d7dac6]">Each timing extra adds one nightly rate to the estimate.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">Full name<input className={field} autoComplete="name" minLength={2} maxLength={100} value={form.name} onChange={e=>change('name',e.target.value)} required/></label>
          <label className="block text-sm font-semibold">WhatsApp number<input className={field} type="tel" autoComplete="tel" maxLength={22} value={form.phone} onChange={e=>change('phone',e.target.value)} required/></label>
        </div>
        {estimate&&<div className="flex justify-between gap-3 rounded-xl border border-[#5b614d] p-3" aria-live="polite">
          <div><strong>Estimated total</strong><p className="text-xs text-[#d7dac6]">{estimate.nights} {estimate.nights===1?'night':'nights'}{estimate.extraNights?' + '+estimate.extraNights+' timing '+(estimate.extraNights===1?'extra':'extras'):''}</p></div>
          <strong>{amount(estimate.total)}</strong>
        </div>}
        <p className="text-sm text-[#d7dac6]">We’ll confirm availability, the total, and payment on WhatsApp.</p>
        {error&&<p role="alert" className="text-sm text-[#ffb4a9]">{error}</p>}
        <button className={button} type="submit" disabled={busy||!price}>{busy?'Saving…':'Submit & continue to WhatsApp'}</button>
      </form>}
    </section>
  </main>
}
