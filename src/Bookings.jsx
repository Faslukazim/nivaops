import {useState,useEffect,useRef} from 'react'
import {MoreHorizontal,RefreshCw,Loader2} from 'lucide-react'
import {supabase} from './lib/supabase'
import {Btn,fmt,normalizePhone} from './components/ui'
import {manage,cancelBooking} from './services/bookingService'
import {dateInIndia} from './utils/receiptDate'
import {allRows} from './services/pages'
import {stayBOrg} from './BookingWhatsApp'
import {whatsapp} from './utils/staybMessage'

const filters=['Active','History','All','On hold','Verify','Confirmed','Today','Overdue','Refund pending','Expired','Cancelled','Checked in']
function label(b,today){
  if(b.expired_at)return 'Expired'
  if(b.status==='converted')return 'Checked in'
  if(b.status==='cancelled')return b.refund_due>0&&!b.refund_expense_id?'Refund pending':'Cancelled'
  if(b.payment_submission)return 'Awaiting verification'
  return b.hold_until?'On hold':b.expected_join_date<today?'Overdue':b.expected_join_date===today?'Today':'Confirmed'
}
export default function Bookings({properties,onNew,onOpen,manager,onChanged,onMessage,onEnquiries}){
  const [snapshot,setSnapshot]=useState(null),[filter,choose]=useState('Active'),[error,fail]=useState(''),[busy,wait]=useState(false)
  const [version,refresh]=useState(0),[query,search]=useState('')
  const [alertSnapshot,setAlertSnapshot]=useState(null)
  const [readState,setReadState]=useState(null)
  const posting=useRef(false)
  const today=dateInIndia(),scope=properties.map(p=>p.id).sort().join(',')
  const rows=snapshot?.scope===scope?snapshot.rows:[]
  const alerts=alertSnapshot?.scope===scope?alertSnapshot.rows:[]
  const loaded=snapshot?.scope===scope
  const readError=readState?.scope===scope?readState.error:''
  const refreshing=readState?.scope===scope&&readState.loading
  const initial=!!scope&&!!supabase&&!loaded&&!readError
  useEffect(()=>{
    if(!scope||!supabase)return
    let active=true
    setReadState({scope,loading:true,error:''})
    allRows(supabase.from('bookings').select('*,room:rooms(room_number),bed:beds(bed_number)').in('property_id',scope.split(',')).order('expected_join_date').order('id'))
      .then(data=>{if(active){setSnapshot({scope,rows:data??[]});setReadState({scope,loading:false,error:''})}})
      .catch(e=>{if(active)setReadState({scope,loading:false,error:e.message||'Could not load bookings.'})})
    supabase.rpc('admission_alerts').then(({data,error})=>{
      if(active&&!error)setAlertSnapshot({scope,rows:(data??[]).filter(a=>scope.split(',').includes(a.property_id))})
    }).catch(()=>{})
    const timer=setTimeout(()=>refresh(n=>n+1),60000)
    return ()=>{active=false;clearTimeout(timer)}
  },[scope,version])
  async function run(action){
    if(posting.current)return
    posting.current=true;wait(true);fail('')
    try{await action();onChanged?.();refresh(n=>n+1)}catch(e){fail(e.message)}finally{posting.current=false;wait(false)}
  }
  const isActive=b=>b.status==='pending'&&!b.expired_at||label(b,today)==='Refund pending'
  const visible=rows.filter(b=>(filter==='All'||filter==='Active'&&isActive(b)||filter==='History'&&!isActive(b)||filter===label(b,today)||(filter==='Verify'&&b.payment_submission&&b.status==='pending')||(filter==='Confirmed'&&b.status==='pending'&&b.advance_amount>0)) &&
    [b.name,b.phone,b.room?.room_number].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <main className="space-y-4">
    <header className="flex items-center justify-between"><h1 className="font-display text-3xl font-bold">Bookings</h1><Btn onClick={()=>onNew()}>Add booking</Btn></header>
    {alerts.length>0&&<section className="rounded-2xl bg-white border p-4 space-y-2"><strong>Admission reminders</strong>
      {alerts.map((a,i)=><p className="text-sm" key={i}>{a.resident} · {a.kind} {Number(a.balance)>0?fmt(a.balance):''} · {a.deadline}</p>)}
    </section>}
    {manager&&onEnquiries&&<button className="text-sm font-semibold text-tint min-h-11" type="button" onClick={onEnquiries}>Enquiries &amp; follow-ups →</button>}
    {manager&&properties.some(p=>p.organization_id===stayBOrg)&&
      (alerts.length>0||rows.some(b=>b.status==='pending'&&(b.expected_join_date<=today||b.payment_submission||b.hold_until&&Date.parse(b.hold_until)-Date.now()<=7200000)))&&
      <a className="inline-block font-semibold text-tint" target="_blank" rel="noreferrer" href={whatsapp('919633310117',[
        'StayB · Management reminders · '+today,
        ...alerts.map(a=>a.resident+' · '+a.kind+' '+a.deadline),
        ...rows.filter(b=>b.organization_id===stayBOrg&&b.status==='pending'&&(b.expected_join_date<=today||b.payment_submission||b.hold_until&&Date.parse(b.hold_until)-Date.now()<=7200000)).map(b=>b.name+' · '+(b.payment_submission?'Verify payment':label(b,today))+' · '+b.expected_join_date)
      ].join('\n'))}>Review reminders in WhatsApp</a>}
    <section className="today-deck rounded-[22px] p-4 space-y-3">
      <p className="font-semibold">{loaded?<>{rows.filter(b=>b.status==='pending').length} active · {rows.filter(b=>b.status==='pending'&&b.payment_submission).length} awaiting verification</>:readError?'Bookings unavailable':'Loading bookings…'}</p>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search bookings" className="min-w-0 flex-1 rounded-xl border p-3" placeholder="Name, phone or room" value={query} onChange={e=>search(e.target.value)}/>
        <select aria-label="Booking status" className="rounded-xl border p-3" value={filter} onChange={e=>choose(e.target.value)}>{filters.map(f=><option key={f}>{f}</option>)}</select>
        <button type="button" aria-label="Refresh bookings" className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-border bg-white" disabled={refreshing||busy} onClick={()=>refresh(n=>n+1)}>{refreshing?<Loader2 size={18} className="motion-safe:animate-spin" aria-hidden="true"/>:<RefreshCw size={18} aria-hidden="true"/>}</button>
      </div>
    </section>
    {error&&<p role="alert" className="text-coral">{error}</p>}
    {readError&&<div role="alert" className="rounded-xl border border-coral/20 p-3 text-sm text-coral">{readError} <button type="button" className="min-h-11 font-semibold underline" onClick={()=>refresh(n=>n+1)}>Retry</button></div>}
    {initial&&<div role="status" aria-label="Loading bookings" className="space-y-3">{[0,1,2].map(i=><div key={i} aria-hidden="true" className="rounded-2xl border border-border bg-white p-4 space-y-3"><div className="h-4 w-1/3 rounded bg-surface"/><div className="h-3 w-2/3 rounded bg-surface"/><div className="h-9 w-1/3 rounded bg-surface"/></div>)}</div>}
    {loaded&&!readError&&!visible.length&&<p className="text-sm text-slate2">No matching bookings</p>}
    {visible.map(b=>{
      const state=label(b,today), pending=b.status==='pending',due=b.hold_until&&pending&&Date.parse(b.hold_until)-Date.now()<=7200000
      const p=properties.find(p=>p.id===b.property_id)
      return <article key={b.id} className="space-y-2 rounded-2xl border border-border bg-white p-4 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><strong className="min-w-0 break-words text-base">{b.name}</strong>
          <span className={due||state==='Overdue'?'font-semibold text-coral':pending?'font-semibold text-leaf':'text-slate2'}>{state}</span></div>
        <p>{p?.name} · Room {b.room?.room_number} · Bed {b.bed?.bed_number} · {b.expected_join_date}</p>
        <p>Advance {fmt(b.advance_amount)} · {b.phone||'Missing phone'} · {b.move_in_terms?fmt(b.move_in_terms.monthlyRent)+'/mo':'Missing rent terms'}</p>
        {pending&&b.hold_until&&!b.payment_submission&&<p className="text-amber">{due?'Expiring · ':''}Hold until {new Date(b.hold_until).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
        {pending&&b.payment_submission&&<p className="text-amber">Bed retained · submitted {fmt(b.payment_submission.amount)} · {b.payment_submission.method} {b.payment_submission.reference}</p>}
        {b.refund_due!=null&&<p>Refund {fmt(b.refund_due)} · Retained {fmt(b.advance_amount-b.refund_due)}</p>}
        {pending && b.expected_join_date===dateInIndia(new Date(Date.now()+86400000))&&<p className="font-semibold text-amber">Arriving tomorrow · Send a reminder</p>}
        <div className="flex flex-wrap items-center gap-2">
          {pending&&<Btn disabled={busy} onClick={()=>onOpen(!b.hold_until&&!b.payment_submission&&b.expected_join_date<=today?{...b,convert:true}:b)}>{b.payment_submission?'Review':!b.hold_until&&b.expected_join_date<=today?'Check in':'Open booking'}</Btn>}

          {manager&&state==='Refund pending'&&<Btn disabled={busy} onClick={()=>{
            const method=prompt('How was the refund paid? UPI, Cash, Bank transfer or Other','UPI')
            if(!method)return
            const reference=prompt('Payment reference (optional)')
            if(reference!==null&&confirm('Record '+fmt(b.refund_due)+' paid today to '+b.name+'?'))run(()=>manage({action:'refund',id:b.id,method,reference}))
          }}>Record refund</Btn>}
          <details className="open:w-full">
            <summary aria-label="More booking actions and history" className="grid min-h-11 min-w-11 cursor-pointer list-none place-items-center rounded-xl border border-border text-slate2 [&::-webkit-details-marker]:hidden"><MoreHorizontal size={20} aria-hidden="true"/></summary>
            <div className="flex flex-wrap gap-2 pt-2">
          {pending&&b.organization_id===stayBOrg&&b.phone&&!b.payment_submission&&<Btn variant="secondary" onClick={()=>onMessage(b.id)}>WhatsApp</Btn>}
          {pending&&b.organization_id===stayBOrg&&b.phone&&b.advance_amount>0&&<a className="p-3 font-medium text-tint" href={whatsapp(normalizePhone(b.phone),'Hi '+b.name+', your StayB check-in is scheduled for '+b.expected_join_date+'. Please confirm your arrival time.')} target="_blank" rel="noreferrer">Send arrival reminder</a>}
          {pending&&manager&&b.hold_until&&!b.payment_submission&&<select aria-label="Extend hold" disabled={busy} className="rounded-xl border p-2" value="" onChange={e=>{const hours=Number(e.target.value);run(()=>manage({action:'extend',hours,id:b.id}))}}>
            <option value="">Extend hold</option>{[6,12,24,48].map(h=><option key={h} value={h}>+{h} hours</option>)}</select>}
          {pending&&manager&&<Btn disabled={busy} variant="danger" onClick={()=>b.payment_submission?confirm('Reject unverified payment?')&&run(()=>manage({action:'reject',id:b.id,submissionAt:b.payment_submission.at})):run(()=>cancelBooking(b.id,b.bed_id))}>{b.payment_submission?'Reject payment':'Cancel booking'}</Btn>}
            </div>
          <details className="pt-2"><summary className="cursor-pointer py-2 font-semibold">History</summary>
          {b.advance_history?.map((v,i)=><p key={i}>{v.recorded_at?.slice(0,10)} · {fmt(v.amount)} {v.method} {v.reference}</p>)}
          {b.booking_log?.map((v,i)=><p key={i}>{v.at?.slice(0,10)} · {v.extension?'Extended '+v.extension+' hours':v.rejected?'Payment rejected':[v.name,v.arrival,v.reason].join(' ')}</p>)}
          {b.correction_reason}
          </details>
        </details>
        </div>
      </article>
    })}
  </main>
}
