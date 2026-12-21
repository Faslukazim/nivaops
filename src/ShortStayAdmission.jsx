import { useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { dateInIndia } from './utils/receiptDate'

export const SHORT_STAY_LINK = 'https://book.staybhostels.in/?stay=short'
export const isShortStay = row => row.details?.flow === 'short_stay_v1'

const input = 'mt-1 block w-full min-w-0 max-w-full rounded-xl border border-black/20 bg-white p-3 text-base'
const validTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/
const hour = 3600000
const dateLimit = d => new Date(Date.parse(d + 'T00:00Z') + 7 * 24 * hour).toISOString().slice(0, 10)

export function shortStayPayload(values, today) {
  const resident = String(values.get('name') || '').trim()
  const mobile = String(values.get('phone') || '').replace(/[\s()-]/g, '').replace(/^\+91/, '')
  const kind = values.get('property')
  const checkIn = String(values.get('arrival') || '')
  const checkOut = String(values.get('departure') || '')
  const joining = checkIn.slice(0, 10)
  if (resident.length < 2 || resident.length > 100 || !/^[6-9]\d{9}$/.test(mobile)) throw new Error('Enter your name and a valid Indian WhatsApp number.')
  if (kind !== 'standard' && kind !== 'elite') throw new Error('Choose the property agreed with StayB.')
  if (!validTime.test(checkIn) || !validTime.test(checkOut)) throw new Error('Choose a check-in and checkout date and time.')
  const start = Date.parse(checkIn + 'Z')
  const end = Date.parse(checkOut + 'Z')
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      new Date(start).toISOString().slice(0,16) !== checkIn ||
      new Date(end).toISOString().slice(0,16) !== checkOut ||
      joining < today || joining > dateLimit(today) || end <= start || end - start > 48 * hour) {
    throw new Error('Use the agreed dates: check-in within the next 7 days, and checkout after check-in within 48 hours.')
  }
  if (values.get('rules') !== 'on') throw new Error('Confirm the house rules shared with you.')
  return { kind, joining, resident, mobile, info: { flow: 'short_stay_v1', checkIn, checkOut, accepted: true } }
}

export function formatShortStayTime(value) {
  if (typeof value !== 'string' || !validTime.test(value)) return 'Not provided'
  const time = new Date(value + 'Z')
  return Number.isNaN(time.valueOf()) ? 'Not provided' : time.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC'
  })
}

export default function ShortStayAdmission() {
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const today = dateInIndia()

  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    setError('')
    let payload
    try { payload = shortStayPayload(new FormData(event.currentTarget), dateInIndia()) }
    catch (err) { setError(err.message); return }
    submitting.current = true
    setBusy(true)
    try {
      const { error: failure } = await supabase.rpc('stayb_request', payload)
      if (failure?.code === '23505') {
        setError('There’s already an open submission for this number and arrival date. Please message StayB on WhatsApp.')
        return
      }
      if (failure) throw failure
      setSaved(true)
    } catch {
      setError('Could not submit the form. Please try again or message StayB on WhatsApp.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <main className="min-h-screen bg-[#efeadf] text-[#17221a]">
    <header className="bg-[#0f1712] px-5 py-6 text-white">
      <div className="mx-auto max-w-lg"><img src="/stayb/logo.png" width="110" height="40" alt="StayB"/></div>
    </header>
    <section className="mx-auto max-w-lg px-4 py-7 sm:py-10">
      <h1 className="text-3xl font-semibold">Short-stay admission</h1>
      {saved ? <div role="status" className="mt-5 rounded-2xl bg-white p-5">
        <h2 className="text-lg font-semibold">Details received</h2>
        <p className="mt-2">Thanks! Follow the check-in instructions agreed on WhatsApp and bring a photo ID. No payment was taken through this form.</p>
      </div> : <>
        <p className="mt-2 text-sm">Use the timings you agreed with StayB on WhatsApp. Bring a photo ID when you check in.</p>
        <form onSubmit={submit} className="mt-5 space-y-4 rounded-2xl border border-black/10 bg-[#f6f3ec] p-4 sm:p-6">
          <label className="block text-sm font-semibold">Full name
            <input className={input} name="name" autoComplete="name" required minLength={2} maxLength={100}/>
          </label>
          <label className="block text-sm font-semibold">WhatsApp number
            <input className={input} name="phone" type="tel" autoComplete="tel" required maxLength={22} placeholder="10-digit Indian number"/>
          </label>
          <label className="block text-sm font-semibold">Property
            <select className={input} name="property" required defaultValue="">
              <option value="" disabled>Select the agreed property</option>
              <option value="standard">StayB</option><option value="elite">StayB Elite</option>
            </select>
          </label>
          <label className="block min-w-0 text-sm font-semibold">Check-in (IST)
            <input className={input} name="arrival" type="datetime-local" required min={today + 'T00:00'} max={dateLimit(today) + 'T23:59'}/>
          </label>
          <label className="block min-w-0 text-sm font-semibold">Checkout (IST)
            <input className={input} name="departure" type="datetime-local" required min={today + 'T00:00'}/>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input className="mt-1 h-4 w-4 shrink-0" name="rules" type="checkbox" required/>
            <span>I agree to the StayB house rules shared with me on WhatsApp.</span>
          </label>
          <p className="text-sm">StayB uses these details to manage your stay. This form does not reserve a bed or take payment.</p>
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#087743] px-4 py-3 font-semibold text-white disabled:opacity-50">
            {busy ? 'Sending…' : 'Submit details'}
          </button>
        </form>
      </>}
    </section>
  </main>
}
