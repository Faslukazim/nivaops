import { useEffect, useRef, useState } from 'react'
import { ChevronRight, ClipboardList } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { callStaybDriveId } from '../lib/staybDriveId'
import { admissionDisplayFields, fetchAdmissionDetails } from '../utils/admissionDetails'

const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}
const formatDate=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'})
const action='inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4 disabled:opacity-50'

function AdmissionForms({tenant}) {
  const [rows,setRows]=useState(null)
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  const [downloadError,setDownloadError]=useState('')
  const [busy,setBusy]=useState('')
  const active=useRef(false)
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    let current=true
    setRows(null);setFailed(false)
    fetchAdmissionDetails(supabase,{tenantId:tenant.id,stayId:tenant.occupancyId,propertyId:tenant.propertyId})
      .then(value=>{if(current)setRows(value)})
      .catch(()=>{if(current)setFailed(true)})
    return ()=>{current=false}
  },[tenant.id,tenant.occupancyId,tenant.propertyId,retry])
  async function download(row,photo=false) {
    if(busy || !rows?.some(r=>r.id===row.id)) return
    setBusy(row.id+':'+photo);setDownloadError('')
    try {
      // Existing Edge operation revalidates the signed-in manager and stored private reference.
      const file=await callStaybDriveId(photo?'monthly-photo-read':'monthly-read',row.id)
      if(!active.current)return
      const ext=extensions[file?.type]
      if(!ext || (photo && ext==='pdf')) throw Error('Unavailable')
      const bytes=Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))
      const url=URL.createObjectURL(new Blob([bytes],{type:file.type}))
      try {
        const link=document.createElement('a')
        link.href=url;link.download=(photo?'stayb-admission-photo.':'stayb-admission-id.')+ext
        document.body.append(link);link.click();link.remove()
      } finally {setTimeout(()=>URL.revokeObjectURL(url),30000)}
    } catch {if(active.current)setDownloadError('Could not open this private file. Try again.')}
    finally {if(active.current)setBusy('')}
  }
  if(failed)return <button className="min-h-11 px-3 text-sm text-coral" onClick={()=>setRetry(v=>v+1)}>Couldn’t load admission details · Retry</button>
  if(rows===null)return <p role="status" className="p-3 text-sm text-slate2">Loading admission details…</p>
  if(!rows.length)return <p className="p-3 text-sm text-slate2">No submitted monthly form is verified for this stay. Check assigned / linked monthly admissions for earlier paperwork.</p>
  return <div className="divide-y divide-border border-t border-border">
    {downloadError&&<p role="alert" className="p-3 text-sm text-coral">{downloadError}</p>}
    {rows.map(row=><section className="space-y-2 p-3" key={row.id}>
      <p className="text-sm font-semibold">{row.linked_stay_id?'Linked form':'Assigned form'}</p>
      <p className="text-xs text-slate2">Submitted {formatDate.format(new Date(row.submitted_at))}</p>
      <p className="text-xs text-slate2">Original form details · current room and rent records are unchanged.</p>
      <dl className="grid gap-2 whitespace-pre-wrap break-words text-sm">
        {admissionDisplayFields(row).map(([label,value])=><div key={label}><dt className="text-xs text-slate2">{label}</dt><dd>{value}</dd></div>)}
        <div><dt className="text-xs text-slate2">House rules</dt><dd>Agreed on submission</dd></div>
      </dl>
      <div className="flex flex-wrap gap-x-4">
        <button className={action} type="button" disabled={!!busy} onClick={()=>download(row)}>{busy===row.id+':false'?'Opening…':'Download ID'}</button>
        {row.intake&&<button className={action} type="button" disabled={!!busy} onClick={()=>download(row,true)}>{busy===row.id+':true'?'Opening…':'Download photo'}</button>}
      </div>
    </section>)}
  </div>
}
export default function TenantAdmissionDetails({tenant}) {
  const [open,setOpen]=useState(false)
  return <details className="group overflow-hidden rounded-[18px] border border-border" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 p-3 text-sm font-semibold text-ink hover:bg-mist group-open:bg-mist [&::-webkit-details-marker]:hidden">
      <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-tint/10 text-tint"><ClipboardList size={17} aria-hidden="true"/></span>
      Admission details
      <ChevronRight size={16} aria-hidden="true" className="ml-auto text-slate2 transition-transform group-open:rotate-90"/>
    </summary>
    {open&&<AdmissionForms key={tenant.id+':'+tenant.occupancyId} tenant={tenant}/>}
  </details>
}
