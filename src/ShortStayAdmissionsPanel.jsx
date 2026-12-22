import { useEffect, useRef, useState } from 'react'
import { callStaybDriveId, driveShortStayEnabled } from './lib/staybDriveId'
import { supabase } from './lib/supabase'
import { dateInIndia } from './utils/receiptDate'
import { SHORT_ID_BUCKET, SHORT_STAY_LINK, amount, formatShortStayTime, quoteTotal } from './ShortStayAdmission'

const field='mb-2 block w-full min-w-0 max-w-full rounded-xl border border-border px-3 py-2 text-base'
const action='inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4 disabled:opacity-50'
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif','application/pdf':'pdf'}

export default function ShortStayAdmissionsPanel({legacy, refreshLegacy}) {
  const [expanded,setExpanded]=useState(false)
  const [rows,setRows]=useState([])
  const [version,refresh]=useState(0)
  const [problem,setProblem]=useState('')
  const [loading,setLoading]=useState(false)
  const [draft,setDraft]=useState({p_in:'',p_out:'',p_price:'',p_early:false,p_late:false,p_early_fee:'',p_late_fee:''})
  const [link,setLink]=useState('')
  const [copyStatus,setCopyStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const [downloading,setDownloading]=useState('')
  const posting=useRef(false)
  const today=dateInIndia()
  const change=(key,value)=>{setDraft(prev=>({...prev,[key]:value}));setLink('');setCopyStatus('')}
  const price=Number(draft.p_price)
  const earlyFee=draft.p_early?Number(draft.p_early_fee):0
  const lateFee=draft.p_late?Number(draft.p_late_fee):0
  const total=quoteTotal({stay_price:price,early_fee:earlyFee,late_fee:lateFee})

  useEffect(()=>{
    if(!expanded)return
    let active=true
    setLoading(true)
    setProblem('')
    ;(async()=>{
      try{
        const {data,error}=await supabase.from('stayb_short_admissions')
          .select('id,full_name,phone,check_in,check_out,stay_price,early_fee,late_fee')
          .not('submitted_at','is',null).order('submitted_at',{ascending:false}).limit(50)
        if(error)throw error
        if(active)setRows(data)
      }catch{if(active)setProblem('Could not load short-stay admissions.')}
      finally{if(active)setLoading(false)}
    })()
    return ()=>{active=false}
  },[expanded,version])

  async function createLink(event){
    event.preventDefault()
    if(posting.current)return
    setProblem('')
    setCopyStatus('')
    const early=draft.p_in.slice(11,16)<'12:00'
    const late=draft.p_out.slice(11,16)>'11:00'
    if(!draft.p_in||!draft.p_out||draft.p_out<=draft.p_in||draft.p_price===''||!Number.isFinite(total)||total<0||total>100000)
      return setProblem('Check the stay dates and price.')
    if(early!==draft.p_early || late!==draft.p_late)
      return setProblem('Match your options to the timings: before noon is early check-in, after 11 am is late checkout.')
    posting.current=true
    setBusy(true)
    try{
      const {data,error}=await supabase.rpc('new_stayb_short_invite',{...draft,p_price:price,p_early_fee:earlyFee,p_late_fee:lateFee})
      if(error||!data)throw error||Error('Missing invite')
      setLink(SHORT_STAY_LINK+'#'+data)
    }catch{setProblem('Could not create the link. Check that check-in is within 7 days and the stay is at most 48 hours.')}
    finally{posting.current=false;setBusy(false)}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(link);setCopyStatus('Link copied.')}
    catch{setCopyStatus('Select the link above to copy it.')}
  }
  async function download(row){
    if(downloading)return
    setDownloading(row.id)
    setProblem('')
    try{
      const current = driveShortStayEnabled ? await callStaybDriveId('invite-read',row.id) : null
      const data = current
        ? new Blob([Uint8Array.from(atob(current.base64), c => c.charCodeAt(0))], {type:current.type})
        : (await supabase.storage.from(SHORT_ID_BUCKET).download(row.id+'/proof')).data
      const ext=extensions[data?.type]
      if(!ext)throw Error('Unsupported file')
      const url=URL.createObjectURL(data)
      const anchor=document.createElement('a')
      anchor.href=url
      anchor.download='stayb-guest-id.'+ext
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(()=>URL.revokeObjectURL(url),30000)
    }catch{setProblem('Could not download the ID. Please try again.')}
    finally{setDownloading('')}
  }

  return <details className="min-w-0 border-t border-border" onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer py-3 text-sm font-semibold">Legacy short-stay invitations</summary>
    {expanded&&<div className="pb-3 text-sm">
      <form onSubmit={createLink} className="space-y-2">
        <p className="text-slate2">Legacy invitation tool. For new short stays, use Share forms. These individual links expire in 48 hours.</p>
        <label className="block min-w-0">Check-in (IST)<input className={field} type="datetime-local" required min={today+'T00:00'} value={draft.p_in} onChange={e=>change('p_in',e.target.value)}/></label>
        <label className="block min-w-0">Checkout (IST)<input className={field} type="datetime-local" required min={today+'T00:00'} value={draft.p_out} onChange={e=>change('p_out',e.target.value)}/></label>
        <label className="block">Stay price (₹)<input className={field} type="number" min="0" max="100000" step="0.01" required value={draft.p_price} onChange={e=>change('p_price',e.target.value)}/></label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={draft.p_early} onChange={e=>change('p_early',e.target.checked)}/>Allow early check-in (before noon)</label>
        {draft.p_early&&<label className="block">Early check-in charge (₹)<input className={field} type="number" min="0" max="100000" step="0.01" placeholder="0" value={draft.p_early_fee} onChange={e=>change('p_early_fee',e.target.value)}/></label>}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={draft.p_late} onChange={e=>change('p_late',e.target.checked)}/>Allow late checkout (after 11 am)</label>
        {draft.p_late&&<label className="block">Late checkout charge (₹)<input className={field} type="number" min="0" max="100000" step="0.01" placeholder="0" value={draft.p_late_fee} onChange={e=>change('p_late_fee',e.target.value)}/></label>}
        <p className="font-semibold">Total: {amount(total)}</p>
        <button type="submit" className={action} disabled={busy||!!link}>{busy?'Creating…':'Create admission link'}</button>
      </form>
      {link&&<div className="mb-3">
        <input className={field} value={link} readOnly aria-label="Guest admission link" onFocus={e=>e.currentTarget.select()} />
        <button type="button" className={action} onClick={copy}>Copy link</button>
        {copyStatus&&<p role="status">{copyStatus}</p>}
      </div>}
      {problem&&<p className="text-coral" role="alert">{problem}</p>}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border">
        <h3 className="font-semibold">Recent submissions</h3>
        <button type="button" className={action} onClick={()=>{refresh(v=>v+1);refreshLegacy()}}>Refresh</button>
      </div>
      {loading?<p role="status">Loading…</p>:rows.length===0&&legacy.length===0?<p className="text-slate2">No short-stay forms received.</p>:null}
      <ul className="divide-y divide-border">
        {rows.map(r=><li key={r.id} className="break-words py-3">
          <p><strong>{r.full_name}</strong> · {amount(quoteTotal(r))}</p><p className="text-slate2">{r.phone}</p>
          <p>Check-in: {formatShortStayTime(r.check_in)} IST</p><p>Checkout: {formatShortStayTime(r.check_out)} IST</p>
          <button className={action} type="button" onClick={()=>download(r)} disabled={!!downloading}>{downloading===r.id?'Downloading…':'Download ID proof'}</button>
        </li>)}
        {legacy.map(r=><li key={r.id} className="break-words py-3">
          <p><strong>{r.full_name}</strong></p><p className="text-slate2">{r.phone}</p>
          <p>Check-in: {formatShortStayTime(r.details.checkIn)} IST</p><p>Checkout: {formatShortStayTime(r.details.checkOut)} IST</p>
          <p className="text-slate2">Submitted before ID uploads were added.</p>
        </li>)}
      </ul>
    </div>}
  </details>
}
