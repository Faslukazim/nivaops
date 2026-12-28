import {ShortStayRulesIntro,ShortStayRulesReview,ShortStayUploadProgress} from './components/ShortStayRulesIntro';
import { normalizeIndianMobile } from './utils/indianMobile';
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { supabase } from './lib/supabase'
import { callStaybDriveId, staybDriveRecoveryMessage, staybDriveRefreshMessage, encodeShortStayId } from './lib/staybDriveId'
import './shortStayRequest.css'
import { dateInIndia } from './utils/receiptDate'
import { isChristmasClosedStay, applyChristmasFoodRestriction } from './utils/staybChristmasFood'
import { amount, formatShortStayTime } from './ShortStayAdmission'

const rates = { nonac: { without:350, with:450 }, ac: { without:450, with:550 } }
const day = 86400000
const field = 'mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] p-3 text-base text-[#f8f6ef]'
const timingField = field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left'
const checkInTime = '10:00'
const checkoutTime = '11:00'
const earlyChargeCutoff = '09:00'
const previousEarlyChargeCutoff = '06:30'
const requestVersion = 'short_stay_request_v7'
const previousManualVersion = 'short_stay_request_v6'
const previousArrivalVersion = 'short_stay_request_v5'
const previousCutoffVersion = 'short_stay_request_v4'
const previousPaidEarlyVersion = 'short_stay_request_v3'
const priorVersion = 'short_stay_request_v2'
const button = 'inline-flex w-full justify-center rounded-full bg-[#e8cd3e] px-4 py-4 font-semibold text-[#121914] disabled:opacity-50'
const publicWhatsApp = '919633310117'
const idTypes = ['image/jpeg','image/png','image/webp','application/pdf']
const maxIdBytes = 5 * 1024 * 1024
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const dayStamp = (value) => {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return NaN
  const result=Date.parse(value+'T00:00Z')
  return Number.isFinite(result)&&new Date(result).toISOString().slice(0,10)===value?result:NaN
}
const daysAfter = (value,days) => new Date(dayStamp(value)+days*day).toISOString().slice(0,10)
const rateText = (room, food) => (room==='ac'?'AC':'Non-AC') + (food==='with'?' · With food':' · Without food')
export const isShortStayRequest = row => [priorVersion,previousPaidEarlyVersion,previousCutoffVersion,previousArrivalVersion,previousManualVersion,requestVersion].includes(row.details?.flow)

export function getShortStayPrice(room,food,arrival,checkout) {
  if(!Object.hasOwn(rates,room)||!Object.hasOwn(rates[room],food))return null
  const nights=(dayStamp(checkout)-dayStamp(arrival))/day
  if(!Number.isInteger(nights)||nights<1||nights>7)return null
  const rate=rates[room][food]
  return {nights,rate,base:nights*rate}
}

export function earlyCheckInAddsNight(time) {
  return typeof time==='string'&&timePattern.test(time)&&time<earlyChargeCutoff
}

export function getShortStayEstimate(price,early,late) {
  if(!price)return null
  const extraNights=Number(Boolean(early))+Number(Boolean(late))
  return {...price,extraNights,total:price.base+extraNights*price.rate}
}

export function makeShortStayRequest(form,today) {
  const resident=String(form.name||'').trim()
  const mobile=normalizeIndianMobile(form.phone)
  const {room,food,arrival,checkout}=form
  const price=getShortStayPrice(room,food,arrival,checkout)
  if(!price||arrival<today||arrival>daysAfter(today,7))throw Error('Choose check-in within 7 days and a stay of 1 to 7 nights.')
  if(food==='with'&&isChristmasClosedStay(arrival,checkout))throw Error('The mess is closed for these dates. Choose Without food.')
  if(resident.length<2||resident.length>100)throw Error('Enter your full name.')
  if(!/^[6-9]\d{9}$/.test(mobile))throw Error('Enter a valid 10-digit Indian WhatsApp number.')
  const arrivalTime=form.arrivalTime
  if(typeof arrivalTime!=='string'||!timePattern.test(arrivalTime))throw Error('Choose your expected arrival time.')
  const estimate=getShortStayEstimate(price,earlyCheckInAddsNight(arrivalTime),false)
  return {kind:room==='ac'?'ac':'standard',joining:arrival,resident,mobile,info:{
    flow:requestVersion,accepted:true,room,food,checkout,arrivalTime,early:arrivalTime<checkInTime?arrivalTime:null,late:null,
    rate:price.rate,base:price.base,nights:price.nights,extraNights:estimate.extraNights,estimatedTotal:estimate.total,
  }}
}

export function describeShortStayRequest(arrival,info) {
  const price=getShortStayPrice(info.room,info.food,arrival,info.checkout)
  if(!price)return null
  const historical=info.flow===priorVersion
  const standardIn=historical?'11:00':checkInTime
  const legacyEarly=timePattern.test(info.early||'')&&info.early<standardIn?info.early:null
  const usesArrivalTime=[requestVersion,previousManualVersion,previousArrivalVersion].includes(info.flow)
  if(usesArrivalTime&&!timePattern.test(info.arrivalTime||''))return null
  const arrivalTime=usesArrivalTime?info.arrivalTime:(legacyEarly||standardIn)
  const early=arrivalTime<standardIn?arrivalTime:null
  const late=(historical||info.flow===previousPaidEarlyVersion)&&timePattern.test(info.late||'')&&info.late>checkoutTime?info.late:null
  return {price,early,late,arrivalTime,historical,type:rateText(info.room,info.food),
    estimate:historical?null:getShortStayEstimate(price,info.flow===requestVersion?earlyCheckInAddsNight(early):info.flow===previousManualVersion?false:info.flow===previousPaidEarlyVersion?Boolean(early):Boolean(early&&early<previousEarlyChargeCutoff),late),
    checkIn:formatShortStayTime(arrival+'T'+arrivalTime),
    checkOut:formatShortStayTime(info.checkout+'T'+(late||checkoutTime))}
}

function formatWhatsAppTime(date,time) {
  const showYear=date.slice(0,4)!==dateInIndia().slice(0,4)
  const day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',...(showYear?{year:'numeric'}:{}),timeZone:'UTC'}).format(dayStamp(date))
  const [hour,minutes]=time.split(':').map(Number)
  return day+' at '+(hour%12||12)+(minutes?':'+String(minutes).padStart(2,'0'):'')+(hour<12?' a.m.':' p.m.')
}

export function shortStayWhatsApp(payload) {
  const request=describeShortStayRequest(payload.joining,payload.info)
  const nights=request.price.nights+' '+(request.price.nights===1?'night':'nights')
  const room=request.type.replace(' · W',' w')
  const checkIn=formatWhatsAppTime(payload.joining,request.arrivalTime)
  const checkOut=formatWhatsAppTime(payload.info.checkout,request.late||checkoutTime)
  const estimate=request.estimate
    ? 'Estimated total: '+amount(request.estimate.total)+(request.estimate.extraNights?' (includes '+request.estimate.extraNights+' timing '+(request.estimate.extraNights===1?'extra night':'extra nights')+')':'')
    : 'Base price: '+amount(request.price.base)
  const lines=['Hi StayB! I’ve submitted my short-stay details.','',
    payload.resident+' · '+nights+' · '+room,
    'Check-in: '+checkIn+(request.early?' (early requested; please confirm)':''),
    'Checkout: '+checkOut+(request.late?' (late requested)':''),
    estimate,'',
    'Please confirm the final amount and share the payment details.'
  ]
  return 'https://wa.me/'+publicWhatsApp+'?text='+encodeURIComponent(lines.join('\n'))
}

export function shortStayRecoveryWhatsApp(payload) {
  const date=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(dayStamp(payload.joining))
  const message='Hi StayB! I’m following up about a short stay under '+payload.resident+' for '+date+'. Please confirm the final amount and share the payment details.'
  return 'https://wa.me/'+publicWhatsApp+'?text='+encodeURIComponent(message)
}

export default function ShortStayRequest() {
  const today=dateInIndia()
  const [form,setForm]=useState(()=>({room:'nonac',food:'without',arrival:today,checkout:daysAfter(today,1),arrivalTime:checkInTime}))
  const [error,setError]=useState('')
  const [sent,setSent]=useState('')
  const [recovery,setRecovery]=useState('')
  const [busy,setBusy]=useState(false)
  const [rulesSeen,setRulesSeen]=useState(false)
  const posting=useRef(false)
  const driveAttempt=useRef(null)
  const redirectTimer=useRef(null)
  useEffect(()=>{
    if(!sent&&!recovery)return
    window.scrollTo(0,0)
    if(!sent)return
    redirectTimer.current=window.setTimeout(()=>{
      try { window.location.assign(sent) } catch { /* The saved confirmation has a manual WhatsApp link. */ }
    },1800)
    return ()=>window.clearTimeout(redirectTimer.current)
  },[sent,recovery])
  const price=getShortStayPrice(form.room,form.food,form.arrival,form.checkout)
  const estimate=timePattern.test(form.arrivalTime)?getShortStayEstimate(price,earlyCheckInAddsNight(form.arrivalTime),false):null
  const closureOnly=isChristmasClosedStay(form.arrival,form.checkout)
  const change=(key,value)=>setForm(prev=>applyChristmasFoodRestriction({
    ...prev,[key]:value,...(key==='arrival'&&value&&(!prev.checkout||prev.checkout<=value||prev.checkout>daysAfter(value,7))?{checkout:daysAfter(value,1)}:{})
  }))
  async function submit(event){
    event.preventDefault()
    if(posting.current||sent||recovery||!rulesSeen)return
    setError('')
    let payload
    const fields=new FormData(event.currentTarget)
    if(fields.get('rules')!=='on'){setError('Confirm the StayB short-stay rules before continuing.');return}
    setForm(prev=>({...prev,name:String(fields.get('name')||''),phone:String(fields.get('phone')||'')}))
    try{payload=makeShortStayRequest({...form,name:fields.get('name'),phone:fields.get('phone')},dateInIndia())}
    catch(err){setError(err.message);return}
    const idFile=fields.get('proof')
    posting.current=true;setBusy(true)
    try{
      let proof
      try{proof=await encodeShortStayId(idFile)}
      catch(err){setError(err.message);return}
      let failure
      if(driveAttempt.current?.proof!==proof || driveAttempt.current?.details!==JSON.stringify(payload)){
        driveAttempt.current={proof, details:JSON.stringify(payload), id:crypto.randomUUID()}
      }
      try {
        const result=await callStaybDriveId('submit',driveAttempt.current.id,{details:payload,proof})
        if(result?.ok!==true)throw Error(staybDriveRecoveryMessage)
      } catch(err){ failure=err }
      if(failure){
        if(failure.code==='PST01')setError('An existing booking enquiry uses this number and date. Please message StayB to complete your short-stay request.')
        else if(failure.code==='23505')setRecovery(shortStayRecoveryWhatsApp(payload))
        else if(failure.code==='55000')setError(staybDriveRefreshMessage)
        else if(failure.code==='busy')setError('Upload still processing. Wait a minute and retry with the same file and details.')
        else if(failure.code==='22023')setError('Check your details and choose a JPG, PNG, WebP or PDF up to 5 MB.')
        else throw failure
        return
      }
      driveAttempt.current=null
      const url=shortStayWhatsApp(payload)
      setSent(url)
      // Show the saved confirmation before continuing to WhatsApp.
    }catch{setError(staybDriveRecoveryMessage)}
    finally{posting.current=false;setBusy(false)}
  }
  return <main className="stayb-short-request min-h-screen w-full min-w-0 overflow-x-clip bg-[#121914] font-['Inter_Tight',Arial,sans-serif] text-[#f8f6ef] [color-scheme:dark]">
    {busy&&<ShortStayUploadProgress/>}
    <section className="mx-auto box-border w-full min-w-0 max-w-md px-4 py-5 sm:px-5 sm:py-8">
      <a href="https://staybhostels.in" className="mb-3 inline-block"><img src="/stayb/logo.png" width="74" height="27" alt="StayB"/></a>
      <h1 className="font-['Instrument_Serif',Georgia,serif] text-4xl leading-none">{!rulesSeen&&!sent&&!recovery?"Welcome to StayB.":"Book a short stay"}</h1>
      {recovery ? <div className="mt-4 space-y-3" role="status">
        <h2 className="text-lg font-semibold">Request already received</h2>
        <p className="text-sm text-[#d7dac6]">This number already has an open request for that date. Continue on WhatsApp to follow up.</p>
        <a className={button} href={recovery}>Continue on WhatsApp</a>
        <button type="button" className="min-h-11 text-sm underline" onClick={()=>setRecovery('')}>Edit details</button>
      </div> : sent ? <div className="mt-5 space-y-4 rounded-xl border border-[#5b614d] p-5 text-center" role="status">
        <CheckCircle2 className="mx-auto text-[#e8cd3e]" size={36} aria-hidden="true"/>
        <h2 className="text-xl font-semibold">Request received</h2>
        <p className="text-sm text-[#d7dac6]">Your details are saved. Continue on WhatsApp for payment.</p>
        <a className={button} href={sent} onClick={()=>window.clearTimeout(redirectTimer.current)}>Continue on WhatsApp</a>
      </div> : !rulesSeen ? <ShortStayRulesIntro onContinue={()=>{setRulesSeen(true);window.scrollTo(0,0)}}/> : <form onSubmit={submit} aria-busy={busy} className="mt-5 space-y-5">
        <fieldset className="min-w-0 space-y-3"><legend className="mb-2 font-semibold">Personal details</legend>
          <label className="block min-w-0 text-sm font-semibold">Full name<input className={field} name="name" defaultValue={form.name||''} autoComplete="name" minLength={2} maxLength={100} onInput={()=>setError('')} required/></label>
          <label className="block min-w-0 text-sm font-semibold">WhatsApp number<input className={field} name="phone" defaultValue={form.phone||''} type="tel" inputMode="tel" autoComplete="tel" maxLength={30} onInput={()=>setError('')} required/></label>
        </fieldset>
        <fieldset className="min-w-0 space-y-3 border-t border-white/15 pt-3"><legend className="font-semibold">Stay details</legend>
                <label className="block text-sm font-semibold">Room &amp; meals <span className="font-normal text-[#d7dac6]">· Four sharing</span>
          <select className={field} aria-label="Room and meals" value={form.room+'-'+form.food} onChange={e=>{
            const [room,food]=e.target.value.split('-')
            setForm(prev=>applyChristmasFoodRestriction({...prev,room,food}))
          }}>
            {Object.entries(rates).flatMap(([room,options])=>Object.entries(options).map(([food,rate])=><option key={room+food} value={room+'-'+food} disabled={closureOnly&&food==='with'}>
              {rateText(room,food)} · {amount(rate)}/night
            </option>))}
          </select>
        </label>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <label className="block min-w-0 text-sm font-semibold">Check-in <span className="font-normal text-[#d7dac6]">· 10 AM</span>
            <input className={timingField} type="date" min={today} max={daysAfter(today,7)} value={form.arrival} onChange={e=>change('arrival',e.target.value)} required/>
          </label>
          <label className="block min-w-0 text-sm font-semibold">Checkout <span className="font-normal text-[#d7dac6]">· 11 AM</span>
            <input className={timingField} type="date" min={form.arrival?daysAfter(form.arrival,1):daysAfter(today,1)} max={form.arrival?daysAfter(form.arrival,7):undefined} value={form.checkout} onChange={e=>change('checkout',e.target.value)} required/>
          </label>
        </div>
        {closureOnly&&<p role="status" className="text-xs leading-relaxed text-[#d7dac6]">The mess is closed from 24–27 December. Only stays without food are available for these dates.</p>}
        <label className="block min-w-0 text-sm font-semibold">Expected check-in time (IST)
          <input className={timingField} type="time" value={form.arrivalTime} onChange={e=>change('arrivalTime',e.target.value)} required/>
        </label>
        <p className="text-xs leading-relaxed text-[#d7dac6]">Need an earlier check-in or later checkout? Confirm with StayB on WhatsApp.</p>
        {estimate&&<div className="flex items-center justify-between gap-2 border-t border-white/15 pt-3" aria-live="polite">
          <div><strong className="text-sm">Estimated total</strong><p className="text-xs text-[#d7dac6]">{estimate.nights} {estimate.nights===1?'night':'nights'}{estimate.extraNights?' + 1 early check-in night':''}</p></div>
          <strong>{amount(estimate.total)}</strong>
        </div>}
        </fieldset>
        <fieldset className="min-w-0 space-y-3 border-t border-white/15 pt-3"><legend className="font-semibold">Identification</legend>
        <label className="block min-w-0 text-sm font-semibold">Government photo ID
          <input name="proof" className={field+' text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-[#f8f6ef] file:px-2 file:py-1 file:text-[#121914]'}
            type="file" accept={idTypes.join(',')} required disabled={busy} onChange={()=>setError('')}/>
          <span className="mt-1 block text-xs font-normal text-[#d7dac6]">Photo or PDF, up to 5 MB. Your ID stays private and isn’t shared on WhatsApp.</span>
        </label>
        </fieldset>
        <ShortStayRulesReview/>
        {error&&<p role="alert" className="text-sm text-[#ffb4a9]">{error}</p>}
        {busy&&<p role="status" className="text-center text-sm text-[#d7dac6]">Uploading your ID and saving your request. Please wait.</p>}
        <button className={button+' items-center gap-2'} type="submit" disabled={busy||!price}>{busy?<><Loader2 size={20} className="motion-safe:animate-spin" aria-hidden="true"/>Saving request…</>:'Continue on WhatsApp'}</button>
        <p className="text-center text-xs text-[#d7dac6]">Final amount and payment details are confirmed on WhatsApp.</p>
      </form>}
    </section>
  </main>
}
