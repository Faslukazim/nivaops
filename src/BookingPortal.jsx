import { callStaybDriveId, driveShortStayEnabled } from './lib/staybDriveId'
import { ReplyToRequest } from './BookingWhatsApp'
import { SHORT_STAY_LINK, amount, isShortStay } from './ShortStayAdmission'
import { describeShortStayRequest, isShortStayRequest } from './ShortStayRequest'
import ShortStayAdmissionsPanel from './ShortStayAdmissionsPanel'
import ShortStayConfirmation from './ShortStayConfirmation'
import MonthlyAdmissionsPanel from './MonthlyAdmissionsPanel'
import { FollowUpQueue } from './components/FollowUpQueue'
import ActionSheet from './components/ActionSheet'
import { supportsStayBEnquiries } from './utils/enquiryMatches'
import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Check, ArrowRight, Snowflake, Fan, ChevronRight, RefreshCw, Ellipsis } from 'lucide-react'
import { supabase } from './lib/supabase'
import { dateInIndia } from './utils/receiptDate'

const plans = {
  standard: ['StayB', 'Non-AC', 7500],
  elite: ['StayB Elite', 'Non-AC', 7500],
  ac: ['StayB Elite', 'AC', 9000],
}
const money = n => '₹' + n.toLocaleString('en-IN')
const card = 'rounded-[22px] border border-black/10 bg-[#f6f3ec] p-5 sm:p-7 space-y-4'
const button = 'rounded-xl bg-[#087743] px-4 py-3 font-semibold text-white disabled:opacity-50'
const input = 'mt-1 w-full rounded-xl border border-black/20 bg-white p-3 text-base'
const fields = ['Full name','Mobile','Email','Permanent address','Emergency contact','Emergency phone','Relationship','Work or study','Company or institute','Job title or course','Office phone']
const link = new URLSearchParams(location.search)
const today = dateInIndia()
const dates = Array.from({length:31},(_,i)=>dateInIndia(new Date(Date.parse(today+'T00:00Z')+86400000*i)))
const pretty = d => new Date(d+'T00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})

export default function BookingPortal(){
  const preferred = link.get('plan')
  const [kind,select]=useState(['ac','standard','elite'].includes(preferred) ? preferred : '')
  const [day,pick]=useState(dates.includes(link.get('arrival')) ? link.get('arrival') : today)
  const [step,go]=useState(0)
  const [data,setData]=useState({})
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const nonAC = preferred==='elite' ? 'elite' : 'standard'
  function move(i){go(i);window.scrollTo(0,0)}
  async function submit(e){
    e.preventDefault()
    if(!kind || busy) return
    if(!data['Full name']?.trim() || data['Full name'].trim().length<2) return fail('Enter your full name.')
    if(dateInIndia()!==today) return fail('The date changed. Reload to choose your date.')
    setBusy(true)
    try{
      const {'Full name':resident,Mobile:mobile,...info}=data
      const {error}=await supabase.rpc('stayb_request',{kind,joining:day,resident,mobile,info:{...info,accepted:true}})
      if(error) throw error
      setData({})
      move(3)
    }catch{fail('Could not send your request. If you have already applied for this date, please contact StayB.')}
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
              {step===3?'Request':'Plan your'} <em className="text-[#e8cd3e]">{step===3?'received':'stay'}.</em>
            </h1>
          </div>
          <img className="h-28 w-24 rounded-t-full object-cover sm:h-40 sm:w-64 sm:rounded-xl" src="/stayb/room.webp" alt="A room at StayB"/>
        </div>
      </div>
    </header>
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-10 sm:py-9">
      {step===3 ? <section className={card}>
        <Check aria-hidden="true"/>
        <p>Thanks! We’ll contact you about your {plans[kind][1]} request for {pretty(day)} and arrange a visit. No bed has been reserved.</p>
      </section> :
      <form onSubmit={submit} className="mx-auto max-w-2xl space-y-5 rounded-[22px] border border-black/10 bg-[#f6f3ec] p-5 sm:p-8">
        <fieldset>
          <legend className="mb-3 font-semibold">Which room would you like to see?</legend>
          <div className="grid grid-cols-2 gap-3">
            {['ac',nonAC].map(key=><button key={key} type="button" aria-pressed={kind===key} onClick={()=>select(key)}
              className="space-y-2 rounded-2xl border border-black/20 p-4 text-left aria-pressed:border-[#17221a] aria-pressed:bg-[#e8cd3e]/30">
              {key==='ac'?<Snowflake/>:<Fan/>}
              <strong className="block">{plans[key][1]}</strong>
              <span className="block text-sm">{money(plans[key][2])} / month</span>
            </button>)}
          </div>
          <p className="mt-2 text-sm">Four sharing · Food included</p>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {['Full name','Mobile'].map((f,i)=><label key={f} className="min-w-0 text-sm font-semibold">{f}
            <input required maxLength={i?10:100} autoComplete={i?'tel-national':'name'} pattern={i?'[6-9][0-9]{9}':undefined} placeholder={i?'10-digit Indian number':'Your name'} minLength={i?10:2} type={i?'tel':'text'} value={data[f]||''} onChange={e=>setData({...data,[f]:e.target.value})} className={input}/>
          </label>)}
        </div>
        <label className="block text-sm font-semibold">Preferred move-in date
          <select value={day} onChange={e=>pick(e.target.value)} className={input}>
            {dates.map(d=><option key={d} value={d}>{d===today?'Today · ':''}{pretty(d)}</option>)}
          </select>
        </label>
        <p className="text-sm">StayB will contact you to check availability and arrange a visit. You can book or move in after your visit. No payment is needed now.</p>
        {error && <p role="alert">{error}</p>}
        <button className="flex w-full justify-center gap-2 rounded-full bg-[#e8cd3e] px-4 py-4 font-semibold text-[#0f1712] disabled:opacity-50" disabled={busy||!kind}>{busy?'Sending…':'Send request'}<ArrowRight/></button>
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
    'Share your preferred move-in date and contact details so we can arrange a visit 👇',
    'https://book.staybhostels.in/?plan=' + plan,
    '',
    'After your visit, you can reserve a bed or move in, subject to availability.',
  ].join('\n')

  return <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
    {standard ? <span className="text-sm font-medium">StayB · Non-AC</span> :
      <select aria-label="Room type to share" value={selection} onChange={e=>setSelection(e.target.value)}
        className="min-h-11 rounded-xl border bg-white px-3 text-base">
        {['ac','elite'].map(key=><option key={key} value={key}>StayB Elite · {plans[key][1]}</option>)}
      </select>}
    <a href={'https://wa.me/?text=' + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4">
      <MessageCircle size={18} aria-hidden="true"/>Share booking link
    </a>
  </div>
}

const requestDate = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'})
function compactStayDates(arrival, checkout) {
  const format = (value) => {
    const date = new Date(String(value) + 'T00:00:00Z')
    return Number.isFinite(+date) ? requestDate.format(date) : ''
  }
  const start=format(arrival), end=format(checkout)
  if (!start) return end
  return end ? start+' → '+end : start
}
const rowAction = 'inline-flex min-h-11 items-center gap-1.5 rounded px-1 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50'

const stayBRequestProperties=['ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4']

export function Requests({propertyId,onOpen,canDelete,openMatchesRequest,onShortConfirmed,onMonthlyAttached,expanded,onExpandedChange}){
  const [rows,setRows]=useState([])
  const [requestLoading,setRequestLoading]=useState(false)
  const [requestsLoaded,setRequestsLoaded]=useState(false)
  const [view,setView]=useState(canDelete?'attention':'short')
  useEffect(()=>{if(!canDelete)setView('short')},[canDelete])
  const [workspaceMenu,setWorkspaceMenu]=useState(false)
  const [leadCounts,setLeadCounts]=useState(null)
  const chooseView=next=>{setView(next);setWorkspaceMenu(false);setOpenShortId('');setConfirmShortId('');setHistoryOpen(next==='history');if(next!=='history')setHandledExpanded(false)}
  const [message,notify]=useState('')
  const [deleting,setDeleting]=useState(null)
  const [followRequest,setFollowRequest]=useState(null)
  const [handled,setHandled]=useState([])
  const [inboxCounts,setInboxCounts]=useState(null)
  const [historyOpen,setHistoryOpen]=useState(false)
  const [closedLeads,setClosedLeads]=useState(null)
  const [copyNote,setCopyNote]=useState('')
  const monthlyLink='https://book.staybhostels.in/?stay=monthly'
  async function copyForm(url){
    try{await navigator.clipboard.writeText(url);setCopyNote('Link copied.')}
    catch{setCopyNote(url)}
  }
  const [handledExpanded,setHandledExpanded]=useState(false)
  const [loadingHandled,setLoadingHandled]=useState(false)
  const [shortMessage,setShortMessage]=useState('')
  const [openShortId,setOpenShortId]=useState('')
  const [confirmShortId,setConfirmShortId]=useState('')
  const [idBusy,setIdBusy]=useState('')
  const [confirmRemoveId,setConfirmRemoveId]=useState('')
  async function requestId(row,remove=false){
    if(idBusy)return
    setIdBusy(row.id);setShortMessage('')
    try{
      const {data:legacy,error}=await supabase.rpc('stayb_short_request_id',{p_id:row.id,p_remove:remove})
      if(error)throw error
      const data=legacy || (driveShortStayEnabled && await callStaybDriveId(remove?'remove':'read',row.id))
      if(!data)throw Error('No ID attached')
      if(remove){
        for(const update of [setRows,setHandled])update(current=>current.map(r=>r.id===row.id?{...r,short_id_attached:false}:r))
        setConfirmRemoveId('')
        setShortMessage('ID removed. The request was kept.')
      }else{
        const extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[data.type]
        if(!extension||!data.base64)throw Error('Unknown file')
        const bytes=Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))
        const url=URL.createObjectURL(new Blob([bytes],{type:data.type}))
        const a=document.createElement('a')
        a.href=url;a.download='stayb-guest-id.'+extension
        document.body.appendChild(a);a.click();a.remove()
        window.setTimeout(()=>URL.revokeObjectURL(url),30000)
      }
    }catch{setShortMessage(remove?'Could not remove the ID. Try again.':'Could not download the ID. Try again.')}
    finally{setIdBusy('')}
  }
  function idActions(row){
    if(!canDelete||!row.short_id_attached)return null
    const confirming=confirmRemoveId===row.id
    return <div className="flex flex-wrap items-center gap-x-3 text-xs">
      <button type="button" className="min-h-11 font-semibold underline" disabled={!!idBusy}
        onClick={()=>requestId(row)}>{idBusy===row.id?'Working…':'Download ID'}</button>
      <button type="button" className="min-h-11 text-coral underline" disabled={!!idBusy}
        onClick={()=>confirming?requestId(row,true):setConfirmRemoveId(row.id)}>{confirming?'Confirm remove ID':'Remove ID'}</button>
      {confirming&&<button type="button" className="min-h-11 underline" disabled={!!idBusy} onClick={()=>setConfirmRemoveId('')}>Cancel</button>}
    </div>
  }
  const changingStatus=useRef(false)
  const [statusBusy,setStatusBusy]=useState(null)
  async function removeRequest(r){
    if(deleting || changingStatus.current || !window.confirm('Delete the request from '+r.full_name+' for '+r.arrival+'? This cannot be undone.'))return
    setDeleting(r.id)
    notify('')
    try {
      const {data,error}=await supabase.rpc('delete_stayb_request',{request_id:r.id})
      if(error)throw error
      setRows(current=>current.filter(row=>row.id!==r.id))
      notify(data?'Request deleted.':'This request is no longer open.')
      reload(v=>v+1)
    } catch {notify('Could not delete request. Refresh and try again.')}
    finally {setDeleting(null)}
  }
  const [version,reload]=useState(0)
  const standard=propertyId==='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'
  const enabled=supportsStayBEnquiries(propertyId)
  const details=useRef(null)
  const summary=useRef(null)
  useEffect(()=>{
    if(!openMatchesRequest||!canDelete||!enabled)return
    onExpandedChange(true)
    chooseView(openMatchesRequest.filter==='all'?'all':'attention')
    const frame=requestAnimationFrame(()=>{
      summary.current?.focus({preventScroll:true})
      details.current?.scrollIntoView({block:'start'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[openMatchesRequest,canDelete,enabled,onExpandedChange])
  const confirmDone=id=>{
    setConfirmShortId('');setOpenShortId('');setRows(current=>current.filter(x=>x.id!==id));setShortMessage('Short stay confirmed. Payment recorded in Finance and bed checked in.');reload(v=>v+1);onShortConfirmed?.()
  }
  const refreshRequests=()=>{notify('');setShortMessage('');reload(v=>v+1)}
  useEffect(()=>{
    if(!enabled||!canDelete||!expanded||!supabase)return
    let active=true
    const load=()=>supabase.rpc('stayb_enquiry_inbox_counts').then(({data,error})=>{
      if(active)setInboxCounts(error?null:data)
    }).catch(()=>{if(active)setInboxCounts(null)})
    load()
    const tick=()=>{if(document.visibilityState==='visible')load()}
    const timer=window.setInterval(tick,60000)
    window.addEventListener('focus',tick)
    return ()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',tick)}
  },[enabled,canDelete,expanded,version])
  useEffect(()=>{
    if(!enabled||!canDelete||!expanded||!historyOpen||!supabase)return
    let active=true
    setClosedLeads(null)
    supabase.from('stayb_followups').select('id,contact_name,beds,room_type,kind,target_date,status,linked_booking_id')
      .eq('organization_id','d58a3cb8-9b68-4947-b743-0da9f0e27a41').in('status',['booked','closed']).order('created_at',{ascending:false}).limit(50)
      .then(({data,error})=>{if(active)setClosedLeads(error?false:data??[])}).catch(()=>{if(active)setClosedLeads(false)})
    return ()=>{active=false}
  },[enabled,canDelete,expanded,historyOpen,version])
  useEffect(()=>{
    if(!enabled||!expanded||!supabase)return
    let active=true
    setRequestLoading(true)
    supabase.from('stayb_requests').select('*').in('property_id',stayBRequestProperties).eq('closed',false).order('created_at',{ascending:false}).then(({data,error})=>{
      if(!active)return
      setRequestLoading(false)
      if(error)notify('Unable to load requests.')
      else {setRows(data??[]);setRequestsLoaded(true)}
    }).catch(()=>{if(active){setRequestLoading(false);notify('Unable to load requests.')}})
    return ()=>{active=false}
  },[propertyId,version,enabled,expanded])
  useEffect(()=>{
    if(!enabled||!expanded||!handledExpanded||!canDelete||!supabase)return
    let active=true
    setLoadingHandled(true)
    supabase.from('stayb_requests').select('id,full_name,arrival,short_stay_resolution,short_id_attached')
      .in('property_id',stayBRequestProperties).eq('closed',true).not('short_stay_resolution','is',null)
      .order('short_stay_resolved_at',{ascending:false}).limit(30).then(async ({data,error})=>{
        if(!active)return
        if(error)setShortMessage('Could not load handled requests.')
        else {
          const ids=data.map(r=>r.id)
          if(ids.length){
            const result=await supabase.from('stayb_short_stays').select('source_request_id,checked_out_at').in('source_request_id',ids)
            if(!active)return
            if(result.error){setShortMessage('Could not check linked stays. Refresh before reopening.');setHandled([])}
            else {const linked=new Map(result.data.map(x=>[x.source_request_id,x]));setHandled(data.map(x=>({...x,linked:linked.get(x.id)})))}
          }else setHandled([])
        }
        setLoadingHandled(false)
      }).catch(()=>{if(active){setShortMessage('Could not load handled stays.');setLoadingHandled(false);}})
    return ()=>{active=false}
  },[propertyId,version,enabled,expanded,handledExpanded,canDelete])
  async function setShortStatus(r,status){
    if(!canDelete||!status||changingStatus.current||deleting)return
    changingStatus.current=true
    setStatusBusy(r.id)
    setShortMessage('')
    try{
      const {data,error}=await supabase.rpc('set_stayb_short_request_status',{p_id:r.id,p_status:status})
      if(error)throw error
      if(data){
        if(status==='open')setHandled(current=>current.filter(row=>row.id!==r.id))
        else setRows(current=>current.filter(row=>row.id!==r.id))
      }
      setShortMessage(data?(status==='open'?'Request reopened.':status==='confirmed'?'Marked confirmed.':'Marked declined.'):'This request changed. The list has been refreshed.')
      reload(v=>v+1)
    }catch(error){
      setShortMessage(error?.code==='23505'?'Can’t reopen this request while another request is open for the same number and date.':'Could not update the status. Try again.')
    }finally{changingStatus.current=false;setStatusBusy(null)}
  }
  if(!enabled)return null
  const shortStays=rows.filter(isShortStay)
  const shortRequests=rows.filter(isShortStayRequest)
  const bookingRequests=rows.filter(r=>!isShortStay(r)&&!isShortStayRequest(r))
  return <details ref={details} open={expanded} className="scroll-mt-24 rounded-2xl border bg-white px-4" onToggle={e=>{if(e.currentTarget.open!==expanded)onExpandedChange(e.currentTarget.open)}}>
    <summary ref={summary} className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2.5 font-semibold [&::-webkit-details-marker]:hidden">
      <ChevronRight size={16} aria-hidden="true" className={expanded?'shrink-0 rotate-90 text-slate2':'shrink-0 text-slate2'}/>
      Enquiries &amp; follow-ups <span className="ml-auto text-xs font-normal text-slate2">All properties</span>
    </summary>
    {expanded&&<div className="min-w-0 pb-2">
      <div className="grid grid-cols-2 gap-1.5 py-2 sm:grid-cols-4" role="group" aria-label="Enquiry workspace">
        {(canDelete?[['attention','Bed matches'+(leadCounts?.attentionUpdates?' · '+leadCounts.attentionUpdates+' updated':''),leadCounts?.attention],['all','Waiting list'+(leadCounts?.waitingUpdates?' · '+leadCounts.waitingUpdates+' updated':''),leadCounts?.waiting],['short','Short-stay requests',inboxCounts?.short??(requestsLoaded?shortRequests.length:null)],['monthly','Monthly admissions',inboxCounts?.monthly]]:[['short','Short-stay requests',requestsLoaded?shortRequests.length:null],['website','Website requests',requestsLoaded?bookingRequests.length:null]]).map(([key,label,count])=>
          <button type="button" key={key} aria-pressed={view===key} onClick={()=>chooseView(key)} className="flex min-h-11 min-w-0 items-center justify-between gap-1 rounded-lg border border-border px-2 py-1.5 text-left text-xs leading-tight font-medium text-slate2 aria-pressed:border-ink aria-pressed:bg-mist aria-pressed:font-semibold aria-pressed:text-ink"><span>{label}</span><span className="shrink-0 tabular-nums">{count??'—'}</span></button>)}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border pb-1">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-slate2">{({attention:'Available or expected beds. Contact guests to confirm interest.',all:'No suitable beds yet. Follow up when availability changes.',short:'Review requests and confirm after arrival and payment.',monthly:'Review submitted forms, then assign the tenant.',history:'Handled enquiries and past admissions.',website:'Website enquiries to reply to or track.',tools:'Share booking and admission links.'})[view]}</p>
        <button type="button" aria-label="More enquiry tools" title="More" onClick={()=>setWorkspaceMenu(true)} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-1 text-xs font-semibold text-slate2">Tools<Ellipsis size={18} aria-hidden="true"/></button>
      </div>
      <ActionSheet open={workspaceMenu} title="Enquiries & follow-ups" onClose={()=>setWorkspaceMenu(false)}>
        <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium" onClick={()=>{refreshRequests();setWorkspaceMenu(false)}}><RefreshCw size={16} aria-hidden="true"/>Refresh</button>
        {canDelete&&<><button type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-medium" onClick={()=>copyForm(SHORT_STAY_LINK)}>Copy short-stay form link</button>
        <button type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-medium" onClick={()=>copyForm(monthlyLink)}>Copy monthly form link</button>
        {copyNote&&<p className="break-all px-3 text-xs text-slate2" role="status">{copyNote}</p>}
        <button type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-medium" onClick={()=>chooseView('history')}>History</button></>}
        <button type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-medium" onClick={()=>chooseView('website')}>Website requests{requestsLoaded?' · '+bookingRequests.length:''}</button>
        <button type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-sm font-medium" onClick={()=>chooseView('tools')}>Booking tools</button>
      </ActionSheet>
      {canDelete&&bookingRequests.length>0&&view==='attention'&&<button type="button" className="flex min-h-11 w-full items-center justify-between border-b border-border text-sm font-medium" onClick={()=>chooseView('website')}>Website requests <span className="flex items-center gap-2 text-xs text-slate2">{bookingRequests.length}<ChevronRight size={15}/></span></button>}
      {canDelete&&<FollowUpQueue active={expanded} selectedFilter={view==='all'?'all':'attention'} show={view==='attention'||view==='all'} refreshKey={version} onCounts={setLeadCounts} openMatchesRequest={openMatchesRequest} websiteRequest={followRequest} clearWebsiteRequest={()=>setFollowRequest(null)} refreshRequests={refreshRequests} onChanged={()=>reload(v=>v+1)} onBook={row=>onOpen(row,'followup-booking')}/>}
      {message&&<p className="pb-2 text-sm text-slate2" role="status">{message}</p>}
      {shortMessage&&<p className="pb-2 text-sm text-slate2" role="status">{shortMessage}</p>}
      {view==='short'&&<section className="min-w-0" aria-label="Short stays">
      {!requestsLoaded&&!message&&<p className="py-3 text-sm text-slate2">Loading…</p>}
      {requestsLoaded&&!requestLoading&&shortRequests.length===0&&<p className="pb-3 text-sm text-slate2">No open short-stay requests.</p>}
      <ul className="divide-y divide-border">
        {shortRequests.map(r=>{
          const request=describeShortStayRequest(r.arrival,r.details)
          const phone=/^[6-9]\d{9}$/.test(r.phone)?r.phone:''
          const dates=compactStayDates(r.arrival,r.details?.checkout)
          const rowOpen=openShortId===r.id
          const quote=request?(request.estimate?amount(request.estimate.total):amount(request.price.base)):''
          return <li className="min-w-0 py-3 text-sm" key={r.id}>
            <div className="flex min-w-0 items-center gap-2">
              <p className="min-w-0 flex-1 break-words font-semibold">{r.full_name}</p>
              {canDelete&&request?(r.short_id_attached?<button type="button" className="min-h-11 shrink-0 rounded-lg bg-mist px-2 text-xs font-semibold" onClick={()=>setConfirmShortId(r.id)}>Confirm stay</button>:<button type="button" className="min-h-11 shrink-0 rounded-lg bg-mist px-2 text-xs font-semibold" onClick={()=>setOpenShortId(r.id)}>Review ID</button>):phone?<a className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-mist px-2 text-xs font-semibold" href={'https://wa.me/91'+phone} target="_blank" rel="noopener noreferrer"><MessageCircle size={16}/>Reply</a>:null}
              <button type="button" className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-slate2" aria-label={'Details for '+r.full_name} title="Details" onClick={()=>setOpenShortId(r.id)}><Ellipsis size={20} aria-hidden="true"/></button>
            </div>
            <p className="mt-0.5 break-words text-xs text-slate2">{[request?.type,dates,request?.early?'Early check-in requested':null,request?.late?'Late checkout requested':null].filter(Boolean).join(' · ')||'Stay details not available'}</p>
            {quote&&<p className="mt-1 text-xs font-medium tabular-nums">{quote} <span className="font-normal text-slate2">{request.estimate?'estimated':'base price'}</span></p>}
            {!r.short_id_attached&&<p className="mt-1 text-xs font-medium text-amber-800">Government ID missing</p>}
            {confirmShortId===r.id&&<ShortStayConfirmation key={r.id} row={r} onCancel={()=>setConfirmShortId('')} onDone={confirmDone}/>}
            <ActionSheet open={rowOpen} title={r.full_name} subtitle={dates} onClose={()=>{setOpenShortId('');setConfirmRemoveId('')}}>
                {shortMessage&&<p role="status" className="text-sm text-slate2">{shortMessage}</p>}
                {phone&&<a className={rowAction+' text-ink'} href={'https://wa.me/91'+phone} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} aria-hidden="true"/>WhatsApp</a>}
                {r.phone&&<p>Phone: {r.phone}</p>}
                {!r.short_id_attached&&<p className="text-xs text-amber-800">Review the guest's government ID before confirming. If this is an older request with no ID, review it and arrange a new ID submission.</p>}
                {request&&<>
                  <p>Check-in: {request.checkIn} IST{request.early?' · early requested':''}</p>
                  <p>Checkout: {request.checkOut} IST{request.late?' · late requested':''}</p>
                  <p>{request.price.nights} {request.price.nights===1?'night':'nights'}{request.estimate?.extraNights?' + '+request.estimate.extraNights+' timing extra':''}{(request.early||request.late)?' · Confirm total before payment.':''}</p>
                </>}
                {canDelete&&<div className="flex flex-wrap items-center gap-x-3">
                  <button type="button" className="min-h-11 text-slate2 underline underline-offset-4" disabled={!!statusBusy||!!deleting} onClick={()=>setShortStatus(r,'declined')}>{statusBusy===r.id?'Saving…':'Decline request'}</button>
                  {idActions(r)}
                  <button type="button" className="min-h-11 text-coral underline underline-offset-4 disabled:opacity-50" disabled={!!deleting||!!statusBusy} onClick={()=>removeRequest(r)}>{deleting===r.id?'Deleting…':'Delete request'}</button>
                </div>}
            </ActionSheet>
          </li>
        })}
      </ul>
      </section>}
      {canDelete&&view==='monthly'&&<MonthlyAdmissionsPanel onArchiveChange={()=>reload(v=>v+1)} standalone count={inboxCounts?.monthly} refreshKey={version} onAssign={row=>onOpen(row,'monthly-admission')} onLinked={data=>{reload(v=>v+1);onMonthlyAttached?.(data)}}/>}
      {canDelete&&view==='history'&&<section className="border-t border-border">
        <p className="py-3 text-sm font-semibold">History</p>
      <details className="border-t border-border">
        <summary className="cursor-pointer py-3 text-sm font-semibold">Closed enquiries</summary>
        {closedLeads===null?<p className="text-xs text-slate2">Loading…</p>:closedLeads===false?<p className="text-sm text-coral">Could not load history.</p>:!closedLeads.length?<p className="text-xs text-slate2">No closed enquiries.</p>:
          <ul className="divide-y divide-border">{closedLeads.map(r=><li key={r.id} className="py-2 text-sm"><strong>{r.contact_name}</strong><p className="text-xs text-slate2">{r.kind==='shift'?'Room shift · ':''}{r.beds} {r.room_type==='any'?'':r.room_type.toUpperCase()+' '}bed{r.beds===1?'':'s'} · {pretty(r.target_date)} · {r.status==='booked'?'Booked':'Closed'}</p></li>)}</ul>}
      </details>
      <details className="border-t border-border" onToggle={e=>setHandledExpanded(e.currentTarget.open)}>
        <summary className="cursor-pointer py-3 text-sm font-semibold">Handled short stays</summary>
        <p className="text-xs text-slate2">Linked check-ins and payments remain in the stay and Finance records.</p>
        {loadingHandled?<p className="py-2 text-sm text-slate2" role="status">Loading…</p>:
          handled.length===0?<p className="py-2 text-sm text-slate2">No handled requests.</p>:
          <ul className="divide-y divide-border">
            {handled.map(r=><li className="flex flex-wrap items-center justify-between gap-2 text-sm" key={r.id}>
              <p className="min-w-0 break-words"><strong>{r.full_name}</strong> · {pretty(r.arrival)} · {r.short_stay_resolution==='confirmed'?'Confirmed':'Declined'}</p>
              {r.linked?<span className="text-xs font-semibold text-slate2">{r.linked.checked_out_at?'Checked out':'Checked in · payment recorded'}</span>:<button type="button" className="min-h-11 shrink-0 underline" disabled={!!statusBusy||!!deleting} onClick={()=>setShortStatus(r,'open')}>Reopen</button>}
              {idActions(r)}
            </li>)}
          </ul>}
      </details>
      <MonthlyAdmissionsPanel history refreshKey={version}/>
      <ShortStayAdmissionsPanel legacy={shortStays} refreshLegacy={refreshRequests}/>
    </section>}
    {view==='website'&&<section className="min-w-0">
      <p className="py-3 text-sm font-semibold">Website requests{requestsLoaded?' · '+bookingRequests.length:''}</p>
      {!requestsLoaded&&!message&&<p className="text-sm text-slate2">Loading…</p>}{requestsLoaded&&!bookingRequests.length&&<p className="text-sm text-slate2">No website requests.</p>}
      <ul className="divide-y divide-border">
        {bookingRequests.map(r=><li className="min-w-0" key={r.id}><details className="break-words text-sm">
          <summary className="cursor-pointer py-3"><strong>{r.full_name}</strong> · {plans[r.plan]?.[1]} · {pretty(r.arrival)}</summary>
          <div className="space-y-1 pb-3">
            <p className="text-slate2">{r.phone}</p>
            {fields.slice(2).map(f=>r.details?.[f] && <p key={f} className="text-slate2">{f} · {String(r.details[f])}</p>)}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <ReplyToRequest request={r} type={plans[r.plan]?.[1]}/>
              {canDelete&&<button type="button" className="min-h-11 underline underline-offset-4" onClick={()=>{setFollowRequest({...r});chooseView('attention')}}>Track follow-up</button>}
              <button type="button" className="min-h-11 underline underline-offset-4" disabled={deleting===r.id} onClick={()=>onOpen(r,'booking')}>Create booking</button>
              <button type="button" className="min-h-11 underline underline-offset-4" disabled={deleting===r.id} onClick={()=>onOpen(r,'tenant')}>Add tenant</button>
              {canDelete&&<button type="button" className="min-h-11 text-coral underline underline-offset-4 disabled:opacity-50" disabled={!!deleting} onClick={()=>removeRequest(r)}>
                {deleting===r.id?'Deleting…':'Delete request'}
              </button>}
            </div>
          </div>
        </details></li>)}
      </ul>
    </section>}
    {view==='tools'&&<section className="border-t border-border">
      <h3 className="py-3 text-sm font-semibold">Booking tools</h3>
      <div className="pb-3"><ShareBooking standard={standard}/>
        {!canDelete&&rows.length===0&&<button type="button" className="min-h-11 text-sm underline" onClick={refreshRequests}>Refresh requests</button>}
      </div>
    </section>}
    </div>}
  </details>
}
