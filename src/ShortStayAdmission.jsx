import {ShortStayRulesIntro,ShortStayRulesReview,ShortStayUploadProgress} from './components/ShortStayRulesIntro';
import { useEffect, useRef, useState } from 'react'
import { callStaybDriveId, driveShortStayEnabled, encodeShortStayId } from './lib/staybDriveId'
import { supabase } from './lib/supabase'

export const SHORT_STAY_LINK = 'https://book.staybhostels.in/?stay=short'
export const SHORT_ID_BUCKET = 'stayb-short-ids'
export const isShortStay = row => row.details?.flow === 'short_stay_v1'
export const amount = value => new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR', maximumFractionDigits:2, minimumFractionDigits:0}).format(Number(value))
export const quoteTotal = ({stay_price, early_fee, late_fee}) =>
  (Math.round(Number(stay_price)*100)+Math.round(Number(early_fee)*100)+Math.round(Number(late_fee)*100))/100
const types = ['image/jpeg','image/png','image/webp','application/pdf',...(driveShortStayEnabled ? [] : ['image/heic','image/heif'])]
const input = 'mt-1 block w-full min-w-0 max-w-full rounded-xl border border-[#5b614d] bg-[#151e25] p-3 text-base text-[#f8f6ef]'

export function formatShortStayTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return 'Not provided'
  const time = new Date(value.slice(0,16) + 'Z')
  return Number.isNaN(time.valueOf()) ? 'Not provided' : time.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC'
  })
}

export default function ShortStayAdmission() {
  const invite = window.location.hash.slice(1)
  const valid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(invite)
  const [quote, setQuote] = useState(null)
  const [loading, setLoading] = useState(valid)
  const [retry, setRetry] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [rulesSeen,setRulesSeen]=useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const uploaded = useRef(false)

  useEffect(() => {
    if (!valid) return
    let current = true
    setLoading(true)
    setLoadError(false)
    ;(async () => {
      try {
        const {data, error} = await supabase.rpc('get_stayb_short_quote',{p_invite:invite})
        if (error) throw error
        if (current) { setQuote(data); setSaved(data?.submitted === true) }
      } catch {
        if (current) setLoadError(true)
      } finally {
        if (current) setLoading(false)
      }
    })()
    return () => { current = false }
  }, [invite, valid, retry])

  async function submit(event) {
    event.preventDefault()
    if (!quote || saved || submitting.current || !rulesSeen) return
    setError('')
    const values = new FormData(event.currentTarget)
    const name = String(values.get('name') || '').trim()
    const phone = String(values.get('phone') || '').replace(/[\s()-]/g,'').replace(/^\+91/,'')
    const file = values.get('proof')
    if (name.length < 2 || name.length > 100 || !/^[6-9]\d{9}$/.test(phone)) return setError('Enter your name and a valid Indian WhatsApp number.')
    if (values.get('rules') !== 'on') return setError('Confirm the StayB short-stay rules before submitting.')
    if (!uploaded.current && (!file?.size || file.size > 5242880 || !types.includes(file.type))) return setError('Choose a photo or PDF of your ID, up to 5 MB.')
    submitting.current = true
    setBusy(true)
    try {
      if (driveShortStayEnabled) {
        const proof = await encodeShortStayId(file)
        await callStaybDriveId('invite-submit',invite,{proof,details:{name,phone,rules:true}})
        setSaved(true)
        return
      }
      if (!uploaded.current) {
        const {error: failure} = await supabase.storage.from(SHORT_ID_BUCKET).upload(invite+'/proof',file,{contentType:file.type,upsert:false})
        if (failure && !['409','Duplicate','ResourceAlreadyExists','KeyAlreadyExists'].includes(String(failure.statusCode || failure.code)) && !/already exists/i.test(failure.message || '')) throw failure
        uploaded.current = true
      }
      const {data, error: failure} = await supabase.rpc('submit_stayb_short_admission',{p_invite:invite,p_name:name,p_phone:phone,p_rules:true})
      if (failure || data !== true) throw failure || Error('Unknown submission outcome')
      setSaved(true)
    } catch (problem) {
      if (problem.code === '23505') { setError('Use the original details and ID file, or ask StayB for a new link.'); return }
      setError('Could not submit the form. Try again or message StayB if you need a new link.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <main className="min-h-screen bg-[#121914] font-['Inter_Tight',Arial,sans-serif] text-[#f8f6ef] [color-scheme:dark]">
    {busy&&<ShortStayUploadProgress admission/>}
    <header className="border-b border-white/15">
      <div className="mx-auto max-w-xl px-5 py-5"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></div>
    </header>
    <section className="mx-auto max-w-xl px-5 py-8 sm:py-12">
      <p className="text-xs uppercase tracking-[0.14em] text-[#d7dac6]">StayB · Kakkanad</p>
      <h1 className="mt-2 font-['Instrument_Serif',Georgia,serif] text-5xl leading-none sm:text-6xl">{!rulesSeen&&!saved&&quote?"Welcome to StayB.":"Short-stay admission"}</h1>
      {loading ? <p role="status" className="mt-5">Loading your stay…</p> : loadError ?
        <div className="mt-5"><p role="alert">Could not load your stay.</p><button type="button" className="mt-2 min-h-11 underline" onClick={()=>setRetry(v=>v+1)}>Try again</button></div> :
        saved ? <div role="status" className="mt-5 rounded-2xl bg-[#f8f6ef] p-5 text-[#121914]">
          <h2 className="text-xl font-semibold">Details received</h2><p className="mt-2">Thanks! Follow the check-in instructions agreed on WhatsApp. No payment was taken through this form.</p>
        </div> : !quote ? <p className="mt-5">Please use the individual admission link sent by StayB on WhatsApp. If it has expired, ask for a new one.</p> : !rulesSeen ? <ShortStayRulesIntro onContinue={()=>{setRulesSeen(true);window.scrollTo(0,0)}}/> : <>
          <form onSubmit={submit} aria-busy={busy} className="mt-5 space-y-5">
            <fieldset className="space-y-3"><legend className="mb-2 font-semibold">Personal details</legend>
            <label className="block text-sm font-semibold">Full name
              <input className={input} name="name" autoComplete="name" required minLength={2} maxLength={100}/>
            </label>
            <label className="block text-sm font-semibold">WhatsApp number
              <input className={input} name="phone" type="tel" autoComplete="tel" required maxLength={22}/>
            </label>
            </fieldset>
            <fieldset className="space-y-3 border-t border-white/15 pt-3"><legend className="font-semibold">Stay details</legend>
          <dl className="space-y-2 rounded-2xl border border-[#5b614d] p-4 text-sm">
            <div><dt className="inline font-semibold">Check-in: </dt><dd className="inline">{formatShortStayTime(quote.check_in)} IST</dd></div>
            <div><dt className="inline font-semibold">Checkout: </dt><dd className="inline">{formatShortStayTime(quote.check_out)} IST</dd></div>
            <div className="flex justify-between gap-3 border-t border-white/15 pt-2"><dt>Stay price</dt><dd>{amount(quote.stay_price)}</dd></div>
            {Number(quote.early_fee)>0 && <div className="flex justify-between gap-3"><dt>Early check-in</dt><dd>{amount(quote.early_fee)}</dd></div>}
            {Number(quote.late_fee)>0 && <div className="flex justify-between gap-3"><dt>Late checkout</dt><dd>{amount(quote.late_fee)}</dd></div>}
            <div className="flex justify-between gap-3 border-t border-white/15 pt-2 text-base font-semibold"><dt>Agreed total</dt><dd>{amount(quoteTotal(quote))}</dd></div>
          </dl>
            </fieldset>
            <fieldset className="space-y-3 border-t border-white/15 pt-3"><legend className="font-semibold">Identification</legend>
            <label className="block text-sm font-semibold">Photo ID
              <input className={input+' file:mr-3 file:rounded-lg file:border-0 file:bg-[#f8f6ef] file:px-2 file:py-1 file:text-[#121914]'} name="proof" type="file" accept={types.join(',')} required={!uploaded.current} disabled={busy || uploaded.current}/>
              <span className="mt-1 block text-xs font-normal text-[#d7dac6]">Photo or PDF, up to 5 MB. If using Aadhaar, upload a masked copy.</span>
            </label>
            </fieldset>
            <ShortStayRulesReview/>
            <p className="text-sm text-[#d7dac6]">Your ID is for StayB staff to review. This form doesn’t reserve a bed or take payment.</p>
            {error && <p role="alert" className="text-sm text-[#ffb4a9]">{error}</p>}
            <button type="submit" disabled={busy} className="w-full rounded-full bg-[#e8cd3e] px-4 py-4 font-semibold text-[#121914] disabled:opacity-50">
              {busy ? 'Submitting…' : 'Submit details'}
            </button>
          </form>
        </>}
    </section>
  </main>
}
