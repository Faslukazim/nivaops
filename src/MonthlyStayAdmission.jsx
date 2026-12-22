import { normalizeIndianMobile } from './utils/indianMobile';
import { useRef, useState } from 'react'
import { callStaybDriveId, encodeShortStayId } from './lib/staybDriveId'
import './shortStayRequest.css'

const field='mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] px-3 py-3 text-base text-[#f8f6ef]'
const button='inline-flex w-full justify-center rounded-full bg-[#e8cd3e] px-4 py-3 font-semibold text-[#121914] disabled:opacity-50'
const chat='https://wa.me/919633310117'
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
  const keys=['email','address','admissionDate','rentDate','bloodGroup','occupation','institution','title','emergencyInstitution','health']
  const intake=Object.fromEntries(keys.map(k=>[k,String(data.get(k)||'').trim()]))
  if(keys.some(k=>!intake[k]))throw Error('Complete every field. Enter None or Not applicable where appropriate.')
  // A guest can share a known room; the actual bed is assigned by StayB staff.
  intake.room=String(data.get('room')||'').trim() || 'Not assigned'
  return {name,phone,emergencyName,emergencyPhone,rules:true,intake}
}

export default function MonthlyStayAdmission(){
  const [sent,setSent]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const posting=useRef(false)
  const attempt=useRef(null)
  async function submit(event){
    event.preventDefault()
    if(posting.current||sent)return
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
    <header className="border-b border-white/15">
      <div className="mx-auto max-w-xl px-5 py-5"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></div>
    </header>
    <section className="mx-auto max-w-xl px-5 py-7">
      <h1 className="text-3xl font-semibold tracking-tight">Monthly admission</h1>
      {sent?<div className="mt-5 space-y-4" role="status">
        <h2 className="text-xl font-semibold">Admission details received</h2>
        <p className="text-[#d7dac6]">StayB will review your details and complete your admission.</p>
        <a href={chat} className={button}>Back to WhatsApp</a>
      </div>:<>
        <p className="mt-2 text-[#d7dac6]">Fill this in after making your admission payment. Use the dates StayB shared with you.</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block">Full name<input className={field} name="name" required maxLength={100} autoComplete="name"/></label>
          <label className="block">WhatsApp number<input className={field} name="phone" required maxLength={20} type="tel" inputMode="tel" autoComplete="tel"/></label>
          <label className="block">Email<input className={field} type="email" name="email" required maxLength={160} autoComplete="email"/></label>
          <label className="block">Permanent address<textarea className={field} name="address" rows={2} required minLength={5} maxLength={500} autoComplete="street-address"/></label>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="block min-w-0">Room number (optional)<input className={field} name="room" maxLength={30} placeholder="If you know it, e.g. S4"/></label>
            <label className="block min-w-0">Date of admission<input className={field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left'} type="date" name="admissionDate" min="2000-01-01" required/></label>
            <label className="block min-w-0">Rent date<input className={field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left'} type="date" name="rentDate" min="2000-01-01" required/></label>
            <label className="block min-w-0">Blood group
              <select className={field} name="bloodGroup" required defaultValue=""><option value="" disabled>Select</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown'].map(x=><option key={x}>{x}</option>)}</select>
            </label>
          </div>
          <fieldset className="space-y-3">
            <legend className="font-semibold">Emergency contact</legend>
            <label className="block">Name<input className={field} name="emergencyName" required maxLength={100}/></label>
            <label className="block">Phone number<input className={field} name="emergencyPhone" required maxLength={24} type="tel" inputMode="tel"/></label>
            <label className="block">Company or institute<input className={field} name="emergencyInstitution" required placeholder="Not applicable if none" maxLength={180}/></label>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="font-semibold">Work or studies</legend>
            <label className="block">Are you employed or studying?
              <select className={field} name="occupation" required defaultValue=""><option value="" disabled>Select</option><option>Employed</option><option>Studying</option><option>Other</option></select>
            </label>
            <label className="block">Company or institute name<input className={field} name="institution" required placeholder="Not applicable if none" maxLength={180}/></label>
            <label className="block">Job title or course<input className={field} name="title" required placeholder="Not applicable if none" maxLength={180}/></label>
          </fieldset>
          <label className="block">Medical conditions, allergies or medications<textarea className={field} name="health" required placeholder="None if there’s nothing to report" rows={2} maxLength={600}/></label>
          <label className="block">Your photo
            <input className={field+' file:mr-3 file:rounded-md file:border-0 file:px-2 file:py-1'} name="photo" type="file" accept="image/jpeg,image/png,image/webp" required/>
            <span className="mt-1 block text-sm text-[#d7dac6]">JPG, PNG or WebP, up to 5 MB.</span>
          </label>
          <label className="block">ID proof (Aadhaar or other accepted ID)
            <input className={field+' file:mr-3 file:rounded-md file:border-0 file:px-2 file:py-1'} name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required/>
            <span className="mt-1 block text-sm text-[#d7dac6]">Photo or PDF, up to 5 MB. Kept private for admission.</span>
          </label>
          <label className="flex items-start gap-3"><input className="mt-1" name="rules" type="checkbox" required/><span>I agree to the StayB house rules shared with me.</span></label>
          {error&&<p role="alert" className="text-sm text-[#ffc6bb]">{error}</p>}
          <button className={button} type="submit" disabled={busy}>{busy?'Submitting…':'Submit admission'}</button>
        </form>
        <a href={chat} className="mt-5 inline-block text-sm text-[#d7dac6] underline">Need help? Message StayB</a>
      </>}
    </section>
  </main>
}
