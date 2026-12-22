import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {useToast} from '../lib/toast.jsx'
import {fetchProperties,fetchRoomsWithOccupants} from '../services/propertyService'
import {supportsStayBEnquiries} from '../utils/enquiryMatches'
import {shortStayBedEligibility} from '../utils/shortStayAvailability'
import {isAcRoom} from '../utils/roomPricing'

// This is deliberately not a nested form: it can sit inside the monthly admission form.
export default function ShortStayRelocation({stay,fromBed,onDone,onCancel}){
  const toast=useToast()
  const [options,setOptions]=useState(null),[destination,setDestination]=useState('')
  const [confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const posting=useRef(false)
  const expected=String(stay.expected_checkout||'').replace(' ','T')
  const overdue=!expected||Date.parse(expected+'+05:30')<=Date.now()
  useEffect(()=>{
    let current=true
    setOptions(null);setError('')
    fetchProperties().then(async props=>{
      const scoped=props.filter(p=>supportsStayBEnquiries(p.id))
      const groups=await Promise.all(scoped.map(async p=>({p,rooms:await fetchRoomsWithOccupants(p.id,{includePayments:false})})))
      if(!current)return
      const beds=groups.flatMap(({p,rooms})=>rooms.flatMap(r=>r.beds.flatMap(b=>{
        if(b.id===fromBed)return []
        const gap=shortStayBedEligibility(b,expected)
        if(!gap?.eligible||(b.booking&&overdue))return []
        return [{id:b.id,label:p.name+' · '+r.room_number+' Bed '+b.bed_number+' · '+(isAcRoom(r.id)?'AC':'Non-AC')+(gap.bookedFrom?' · Booked '+gap.bookedFrom:'')}]
      })))
      setOptions(beds)
    }).catch(()=>{if(current){setOptions([]);setError('Could not load replacement beds. Refresh to retry.')}})
    return ()=>{current=false}
  },[fromBed,expected,overdue,revision])
  const outside=destination==='unassigned'
  const valid=outside?!!fromBed:!!options?.some(b=>b.id===destination)
  async function save(){
    if(posting.current||!valid||!confirmed)return
    posting.current=true;setSaving(true);setError('')
    try{
      const {data,error}=await supabase.rpc('stayb_move_short_stay',{p_stay:stay.id,p_expected_bed:fromBed??null,p_destination:outside?null:destination,p_confirmed:true})
      if(error||data!==true)throw error||Error('Could not move the guest.')
      toast.success(outside?'Bed released · Short stay remains active, bed unassigned':'Short stay moved · Payment and checkout unchanged')
      onDone?.()
    }catch(err){setError(err.message||'Could not move the guest. Refresh and retry.')}
    finally{posting.current=false;setSaving(false)}
  }
  return <div className="mt-2 grid min-w-0 gap-2 rounded-lg border border-border bg-white p-3 text-sm">
    <p className="font-semibold text-ink">{fromBed?'Move short stay':'Assign short-stay bed'}</p>
    <p className="text-xs text-slate2">{stay.guest_name} · Checkout {expected.slice(0,10)} {expected.slice(11,16)} IST. The same stay and payment are retained.</p>
    <label className="block min-w-0">Replacement bed<select className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-border bg-white px-2 text-base" value={destination} disabled={saving} onChange={e=>{setDestination(e.target.value);setConfirmed(false)}}>
      <option value="">{options===null?'Loading beds…':'Choose bed'}</option>
      {(options??[]).map(b=><option key={b.id} value={b.id}>{b.label}</option>)}
      {fromBed&&<option value="unassigned">No tracked bed · accommodation arranged</option>}
    </select></label>
    {options?.length===0&&<p className="text-xs text-slate2">No compatible replacement bed is currently free.</p>}
    <button type="button" disabled={saving} className="text-left text-xs text-slate2 underline" onClick={()=>{setDestination('');setConfirmed(false);refresh(n=>n+1)}}>Refresh beds</button>
    {outside&&<p className="text-xs text-amber-800">The guest remains active under Unassigned short stays. The bed is released only after physical relocation.</p>}
    <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed} disabled={saving||!valid} onChange={e=>setConfirmed(e.target.checked)}/>
      {outside?'I have arranged alternate accommodation and the original bed is physically clear.':fromBed?'I have physically moved the guest and cleared the original bed.':'I have placed the guest in the selected bed.'}</label>
    {error&&<p role="alert" className="text-xs text-coral">{error}</p>}
    <div className="flex flex-wrap gap-3"><button type="button" disabled={saving||!valid||!confirmed} className="min-h-11 rounded-lg bg-tint px-3 font-semibold text-white disabled:opacity-50" onClick={save}>{saving?'Saving…':outside?'Release bed':'Confirm move'}</button>
      <button type="button" disabled={saving} className="min-h-11 text-slate2" onClick={onCancel}>Cancel</button></div>
  </div>
}
