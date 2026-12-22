import { normalizeIndianMobile } from './utils/indianMobile';
import { useRef, useState } from 'react'
import { CalendarDays, Utensils, Ban, ShieldCheck, ReceiptText, Wallet, ChevronLeft, ChevronRight } from 'lucide-react'
import { callStaybDriveId, encodeShortStayId } from './lib/staybDriveId'
import './shortStayRequest.css'

const field='mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] px-3 py-3 text-base text-[#f8f6ef]'
const button='inline-flex w-full justify-center rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914] disabled:opacity-50'
const chat='https://wa.me/919633310117'
const houseRules=[
  {title:'Notice before moving out',Icon:CalendarDays,text:'Residents must give management at least two weeks’ notice before vacating. The security deposit will not be refunded if prior notice is not given.'},
  {title:'Mess holidays',Icon:Utensils,text:'The mess will be closed on the second Saturday and Sunday of every month.'},
  {title:'Respect the premises',Icon:Ban,text:'Smoking, alcohol and illegal activities are prohibited on hostel premises.'},
  {title:'Look after your belongings',Icon:ShieldCheck,text:'Management is not responsible for lost personal belongings. Residents must take care of their valuables.'},
  {title:'Pay on time',Icon:ReceiptText,text:'Rent and other charges must be paid on or before the due date.'},
  {title:'Deposit and refunds',Icon:Wallet,text:'The security deposit is refundable subject to the rules. Admission fees and room rent, once paid, are non-refundable.'},
];
function RulesIntro({onContinue}){
  const [step,setStep]=useState(0);
  const rule=houseRules[step],Icon=rule.Icon,last=step===houseRules.length-1;
  return <section className="mt-6 space-y-5" aria-label="Read StayB house rules">
    <div className="flex items-center justify-between text-sm font-medium text-[#d7dac6]"><span>House rules</span><span>Rule {step+1} of {houseRules.length}</span></div>
    <div className="flex gap-1.5" aria-hidden="true">{houseRules.map((_,i)=><span key={i} className={'h-1.5 flex-1 rounded-full '+(i<=step?'bg-[#e8cd3e]':'bg-white/15')}/>)}</div>
    <div key={step} className="motion-safe:animate-fade-in flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-white/15 bg-[#151e25] px-5 py-7 text-center" aria-live="polite">
      <div className="mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-[#e8cd3e]/10 text-[#e8cd3e]"><Icon size={31} strokeWidth={1.6} aria-hidden="true"/></div>
      <h2 className="text-xl font-semibold">{rule.title}</h2>
      <p className="mt-3 text-base leading-relaxed text-[#d7dac6]">{rule.text}</p>
    </div>
    <div className="flex gap-3">
      {step>0&&<button type="button" onClick={()=>setStep(n=>n-1)} className="inline-flex min-h-12 items-center justify-center gap-1 rounded-full border border-white/20 px-4 font-semibold"><ChevronLeft size={18} aria-hidden="true"/>Back</button>}
      <button type="button" className={button+' min-h-12 items-center gap-1'} onClick={()=>last?onContinue():setStep(n=>n+1)}>{last?'Continue to admission':'Next'}<ChevronRight size={18} aria-hidden="true"/></button>
    </div>
  </section>
}
const normalize = value => value.normalize('NFKC').replace(/[\s().\-\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,'')
function getDetails(data) {
  const phone=normalizeIndianMobile(data.get('phone'))
  const number=normalize(String(data.get('emergencyPhone')||''))
  const domestic=normalizeIndianMobile(number)
  const emergencyPhone=/^[6-9]\d{9}$/.test(domestic)?'+91'+domestic:number
  const name=String(data.get('name')||'').trim()
  const emergencyName=String(data.get('emergencyName')||'').trim()
  if(name.length<2||emergencyName.length<2)throw Error('Enter your full name and your emergency contact’s name.')
  if(!/^[6-9]\d{9}$/.test(phone))throw Error('Enter a valid Indian WhatsApp number.')
  if(!/^\+[1-9]\d{7,14}$/.test(emergencyPhone))throw Error('Enter a valid emergency number. Include the country code for international numbers.')
  if(data.get('rules')!=='on')throw Error('Confirm the StayB house rules before submitting.')
  const keys=['email','address','admissionDate','bloodGroup','occupation','institution','title','health']
  const intake=Object.fromEntries(keys.map(k=>[k,String(data.get(k)||'').trim()]))
  if(keys.some(k=>!intake[k]))throw Error('Complete every field. Enter None or Not applicable where appropriate.')
  // The old intake contract retains this key. It is no longer collected from guests.
  intake.emergencyInstitution='Not collected'
  // A guest can share a known room; the actual bed is assigned by StayB staff.
  intake.room=String(data.get('room')||'').trim() || 'Not assigned'
  // The guest provides joining date once. StayB handles exceptions internally.
  intake.rentDate=intake.admissionDate
  return {name,phone,emergencyName,emergencyPhone,rules:true,intake}
}

export default function MonthlyStayAdmission(){
  const [sent,setSent]=useState(false)
  const [rulesSeen,setRulesSeen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const posting=useRef(false)
  const attempt=useRef(null)
  async function submit(event){
    event.preventDefault()
    if(posting.current||sent||!rulesSeen)return
    setError('')
    posting.current=true
    setBusy(true)
    try{
      const data=new FormData(event.currentTarget)
      const details=getDetails(data)
      const proof=await encodeShortStayId(data.get('proof'))
      const photo=data.get('photo')
      if(!photo?.size || !['image/jpeg','image/png','image/webp'].includes(photo.type))throw Error('Choose a JPG, PNG or WebP photo up to 5 MB.')
      const photoProof=await encodeShortStayId(photo)
      const hash=await crypto.subtle.digest('SHA-256',await photo.arrayBuffer())
      const photoDigest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
      const key=JSON.stringify([details,photoDigest])
      if(attempt.current?.key!==key||attempt.current?.proof!==proof)
        attempt.current={key,proof,id:crypto.randomUUID()}
      try{
        const idResult=await callStaybDriveId('monthly-start',attempt.current.id,{details,proof,photoDigest})
        if(idResult?.ok!==true)throw Error('Could not upload the ID.')
        const answer=await callStaybDriveId('monthly-photo',attempt.current.id,{proof:photoProof})
        if(answer?.ok!==true)throw Error('Could not upload the photo.')
      }catch(problem){
        if(problem.code==='23505')throw Error('An admission was already received for this number. Message StayB if you need to change it.')
        if(problem.code==='busy')throw Error('Please wait a minute and retry, or message StayB.')
        if(problem.code==='22023'){attempt.current=null;throw Error('Complete every field and choose supported files up to 5 MB each.')}
        throw Error('Could not submit right now. Retry with the same details and ID, or message StayB.')
      }
      attempt.current=null
      setSent(true)
    }catch(problem){setError(problem.message)}
    finally{posting.current=false;setBusy(false)}
  }
  return <main className="min-h-screen bg-[#121914] text-[#f8f6ef] [color-scheme:dark]">
    {busy&&<div className="fixed inset-0 z-50 grid place-items-center bg-[#121914]/90 px-6" role="status" aria-live="polite">
      <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#151e25] p-6 text-center shadow-xl">
        <div aria-hidden="true" className="mx-auto h-9 w-9 rounded-full border-[3px] border-[#e8cd3e]/25 border-t-[#e8cd3e] animate-spin motion-reduce:animate-none"/>
        <p className="mt-4 text-lg font-semibold">Submitting your admission…</p>
        <p className="mt-2 text-sm text-[#d7dac6]">Uploading your photo and ID. Please keep this page open until the submission is complete.</p>
      </div>
    </div>}
    <header className="border-b border-white/15">
      <div className="mx-auto max-w-xl px-5 py-5"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></div>
    </header>
    <section className="mx-auto max-w-xl px-5 py-7">
      <h1 className="text-3xl font-semibold tracking-tight">Monthly admission</h1>
      {sent?<div className="mt-5 space-y-4" role="status">
        <h2 className="text-xl font-semibold">Admission details received</h2>
        <p className="text-[#d7dac6]">StayB will review your details and complete your admission.</p>
        <a href={chat} className={button}>Back to WhatsApp</a>
      </div>:!rulesSeen?<RulesIntro onContinue={()=>{setRulesSeen(true);window.scrollTo({top:0,behavior:"instant"})}}/>:<>
        <p className="mt-2 text-[#d7dac6]">Fill this in after making your admission payment. Enter your agreed joining date.</p>
        <form onSubmit={submit} aria-busy={busy} className="mt-6 space-y-4">
          <label className="block">Full name<input className={field} name="name" required maxLength={100} autoComplete="name"/></label>
          <label className="block">WhatsApp number<input className={field} name="phone" required maxLength={20} type="tel" inputMode="tel" autoComplete="tel"/></label>
          <label className="block">Email<input className={field} type="email" name="email" required maxLength={160} autoComplete="email"/></label>
          <label className="block">Permanent address<textarea className={field} name="address" rows={2} required minLength={5} maxLength={500} autoComplete="street-address"/></label>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="block min-w-0">Room number<input className={field} name="room" maxLength={30} placeholder="e.g. S4 or 11"/></label>
            <label className="block min-w-0">Joining date<input className={field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left'} type="date" name="admissionDate" min="2000-01-01" required/></label>
            <label className="block min-w-0">Blood group
              <select className={field} name="bloodGroup" required defaultValue=""><option value="" disabled>Select</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown'].map(x=><option key={x}>{x}</option>)}</select>
            </label>
          </div>
          <fieldset className="space-y-3">
            <legend className="font-semibold">Emergency contact</legend>
            <label className="block">Name<input className={field} name="emergencyName" required maxLength={100}/></label>
            <label className="block">Phone number<input className={field} name="emergencyPhone" required maxLength={24} type="tel" inputMode="tel"/></label>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="font-semibold">Work or studies</legend>
            <label className="block">Are you employed or studying?
              <select className={field} name="occupation" required defaultValue=""><option value="" disabled>Select</option><option>Employed</option><option>Studying</option><option>Other</option></select>
            </label>
            <label className="block">Your company or institute<input className={field} name="institution" required maxLength={180}/></label>
            <label className="block">Job title or course<input className={field} name="title" required maxLength={180}/></label>
          </fieldset>
          <label className="block">Medical conditions, allergies or medications<textarea className={field} name="health" required rows={2} maxLength={600}/></label>
          <label className="block">Your photo
            <input className={field+' file:mr-3 file:rounded-md file:border-0 file:px-2 file:py-1'} name="photo" type="file" accept="image/jpeg,image/png,image/webp" required/>
            <span className="mt-1 block text-sm text-[#d7dac6]">JPG, PNG or WebP, up to 5 MB.</span>
          </label>
          <label className="block">ID proof (Aadhaar or other accepted ID)
            <input className={field+' file:mr-3 file:rounded-md file:border-0 file:px-2 file:py-1'} name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required/>
            <span className="mt-1 block text-sm text-[#d7dac6]">Photo or PDF, up to 5 MB. Kept private for admission.</span>
          </label>
          <section className="rounded-2xl border border-white/15 bg-[#151e25] p-4" aria-labelledby="stayb-rules-heading">
            <h2 id="stayb-rules-heading" className="font-semibold">StayB house rules</h2>
            <details className="mt-2">
              <summary className="min-h-11 cursor-pointer text-sm font-medium text-[#e8cd3e]">Review all six rules</summary>
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#d7dac6]">
                {houseRules.map(rule=><li key={rule.title}>{rule.text}</li>)}
              </ol>
            </details>
            <label className="mt-4 flex items-start gap-3 border-t border-white/15 pt-4"><input className="mt-1" name="rules" type="checkbox" required/><span>I have read and agree to the StayB house rules.</span></label>
          </section>
          {error&&<p role="alert" className="text-sm text-[#ffc6bb]">{error}</p>}
          <button className={button} type="submit" disabled={busy}>{busy?'Submitting…':'Submit admission'}</button>
        </form>
        <a href={chat} className="mt-5 inline-block text-sm text-[#d7dac6] underline">Need help? Message StayB</a>
      </>}
    </section>
  </main>
}
