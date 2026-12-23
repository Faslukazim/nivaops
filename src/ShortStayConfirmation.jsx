import {useEffect,useRef,useState} from 'react'
import {supabase} from './lib/supabase'
import {useToast} from './lib/toast.jsx'
import {fetchProperties,fetchRoomsWithOccupants} from './services/propertyService'
import {supportsStayBEnquiries} from './utils/enquiryMatches'
import {isAcRoom} from './utils/roomPricing'
import {dateInIndia} from './utils/receiptDate'
import {describeShortStayRequest} from './ShortStayRequest'
import {amount} from './ShortStayAdmission'
import {shortStayBedEligibility} from './utils/shortStayAvailability'

const field='mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-border bg-white px-3 py-2 text-base text-ink'
export default function ShortStayConfirmation({row,onCancel,onDone}){
  const toast=useToast()
  const quote=describeShortStayRequest(row.arrival,row.details)
  const today=dateInIndia()
  const future=row.arrival>today
  const [properties,setProperties]=useState([])
  const [property,setProperty]=useState(row.property_id)
  const [rooms,setRooms]=useState(null)
  const [bed,setBed]=useState('')
  const [checkout,setCheckout]=useState((row.details?.checkout||today)+'T'+(quote?.late||'11:00'))
  const [received,setReceived]=useState(String(quote?.estimate?.total??quote?.price?.base??''))
  const [method,setMethod]=useState('')
  const [reference,setReference]=useState('')
  const [receiptDate,setReceiptDate]=useState(today)
  const [verified,setVerified]=useState(false)
  const [saving,setSaving]=useState(false),[error,setError]=useState('')
  const [version,refresh]=useState(0)
  const posting=useRef(false),dialog=useRef(null)
  useEffect(()=>{
    const node=dialog.current
    if(node&&!node.open)node.showModal()
    return ()=>{if(node?.open)node.close()}
  },[])
  useEffect(()=>{
    let active=true
    fetchProperties().then(p=>{if(active)setProperties(p.filter(p=>supportsStayBEnquiries(p.id)))})
      .catch(()=>{if(active)setError('Could not load properties.')})
    return ()=>{active=false}
  },[])
  useEffect(()=>{
    let active=true
    setRooms(null)
    if(!property)return
    fetchRoomsWithOccupants(property,{includePayments:false}).then(r=>{if(active)setRooms(r)})
      .catch(()=>{if(active){setRooms([]);setError('Could not load beds. Refresh before confirming.')}})
    return ()=>{active=false}
  },[property,version])
  const options=(rooms??[]).flatMap(r=>r.beds.flatMap(b=>{
    const gap=shortStayBedEligibility(b,checkout)
    if(!gap)return []
    const booked=gap.bookedFrom?new Date(gap.bookedFrom+'T00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}):'No joining date'
    return [{id:b.id,roomNumber:r.room_number,bedNumber:b.bed_number,ac:isAcRoom(r.id),...gap,label:'Room '+r.room_number+' · Bed '+b.bed_number+(isAcRoom(r.id)?' · AC':' · Non-AC')+(b.booking?' · '+(gap.bookedFrom?'Booked '+booked:booked)+(gap.eligible?'':' (overlap)'):'')}]
  }))
  const available=options.filter(b=>b.eligible)
  const selected=available.find(b=>b.id===bed)
  const mismatch=selected&&quote&&(row.details?.room==='ac')!==selected.ac
  async function save(e){
    e.preventDefault()
    if(posting.current||future||!row.short_id_attached||!verified||!selected||!method||!receiptDate||!(Number(received)>0))return
    posting.current=true;setSaving(true);setError('')
    try{
      const {data,error}=await supabase.rpc('stayb_confirm_short_stay',{p_request:row.id,p_bed:selected.id,p_checkout:checkout,p_amount:Number(received),p_method:method,p_reference:reference,p_receipt_date:receiptDate})
      if(error||data!==row.id)throw error||Error('Could not confirm. Refresh and check the record.')
      toast.success('Short stay confirmed · '+(properties.find(p=>p.id===property)?.name||'')+' Room '+selected.roomNumber+' Bed '+selected.bedNumber+' · '+amount(Number(received))+' recorded')
      onDone(row.id)
    }catch(e){setError(e.message||'Could not confirm. Refresh and retry with the same details.')}
    finally{posting.current=false;setSaving(false)}
  }
  return <dialog ref={dialog} aria-label="Confirm short stay" onCancel={e=>{e.preventDefault();if(!saving)onCancel()}}
    className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-border bg-white p-0 text-ink shadow-xl backdrop:bg-ink/35 sm:inset-0 sm:m-auto sm:rounded-2xl">
    <form onSubmit={save} className="grid min-w-0 gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-white pb-2">
        <h2 className="text-lg font-semibold">Confirm short stay</h2>
        <button type="button" aria-label="Close confirmation" onClick={onCancel} disabled={saving} className="min-h-11 px-2 font-semibold text-slate2">Close</button>
      </div>
    <div><p className="font-semibold">{row.full_name}</p><p className="mt-1 text-xs text-slate2">{row.phone}</p>
      {quote&&<p className="text-xs text-slate2">{quote.type} · {amount(quote.estimate?.total??quote.price.base)} estimated</p>}
      {row.short_id_attached?<p className="text-xs text-slate2">ID attached. Review it before confirming.</p>:<p role="status" className="text-xs font-semibold text-amber-800">Government ID is required before confirmation.</p>}
      {future&&<p role="status" className="mt-1 text-amber-800">For {row.arrival}. Check in only when the guest arrives; no bed or payment is recorded yet.</p>}
    </div>
    <label>Expected checkout (IST)<input required type="datetime-local" className={field+' appearance-none box-border [&::-webkit-date-and-time-value]:min-w-0'} value={checkout} onChange={e=>{setCheckout(e.target.value);setBed('');setVerified(false)}}/></label>
    <label>Amount received (₹)<input required type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" value={received} onChange={e=>{setReceived(e.target.value);setVerified(false)}} className={field}/></label>
    <div className="grid gap-2 sm:grid-cols-2">
      <label>Payment method<select required className={field} value={method} onChange={e=>{setMethod(e.target.value);setVerified(false)}}><option value="">Select</option>{['Cash','UPI','Bank transfer','Other'].map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Receipt date<input required className={field} type="date" style={{width:"100%",boxSizing:"border-box"}} max={today} min="2026-12-01" value={receiptDate} onChange={e=>{setReceiptDate(e.target.value);setVerified(false)}}/></label>
    </div>
    {method&&method!=='Cash'&&<label>Reference (if available)<input maxLength={100} className={field} value={reference} onChange={e=>{setReference(e.target.value);setVerified(false)}}/></label>}
    <label>Property<select className={field} required value={property} onChange={e=>{setProperty(e.target.value);setBed('')}}>{properties.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label>Bed for short stay<select className={field} required disabled={!rooms} value={bed} onChange={e=>setBed(e.target.value)}>
      <option value="">{rooms?(available.length?'Choose bed':'No beds free for these dates'):'Loading beds…'}</option>
      {options.map(b=><option key={b.id} value={b.id} disabled={!b.eligible}>{b.label}</option>)}
    </select></label>
    {options.some(b=>b.bookedFrom)&&<p className="text-xs text-slate2">Booked beds can be used until the day before monthly joining.</p>}
    <button type="button" onClick={()=>{setBed('');refresh(x=>x+1)}} className="text-left text-xs text-slate2 underline">Refresh available beds</button>
    {mismatch&&<p role="status" className="text-xs text-amber-800">Room type differs from the request. Confirm the agreed room and amount.</p>}
    <label className="flex gap-2 text-xs text-ink"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/>Guest has arrived; I reviewed their ID and verified this payment is not already recorded in Finance.</label>
    {error&&<p role="alert" className="text-sm text-coral">{error}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={future||saving||!row.short_id_attached||!verified||!selected} className="min-h-11 rounded-lg bg-tint px-3 font-semibold text-white disabled:opacity-50" type="submit">{saving?'Confirming…':'Confirm payment & assign bed'}</button>
      <button type="button" className="min-h-11 text-slate2" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </form></dialog>
}
