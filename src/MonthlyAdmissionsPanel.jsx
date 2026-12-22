import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { callStaybDriveId } from './lib/staybDriveId'

const date=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'})
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}
const fields=[['room','Room number'],['email','Email'],['address','Permanent address'],['admissionDate','Joining date'],['rentDate','Rent start date'],['bloodGroup','Blood group'],['emergencyInstitution','Emergency contact’s company / institute'],['occupation','Work or studies'],['institution','Company / institute'],['title','Job title / course'],['health','Medical notes']]
const action='inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4'
export default function MonthlyAdmissionsPanel({onAssign,count,history=false,refreshKey}){
  const [open,setOpen]=useState(false)
  const [rows,setRows]=useState(null)
  const [revision,refresh]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState('')
  useEffect(()=>{
    if(!open)return
    let active=true
    setRows(null);setError('')
    supabase.rpc('stayb_monthly_inbox',{p_history:history})
      .then(({data,error})=>{
        if(!active)return
        if(error||!Array.isArray(data)){setError('Could not load monthly admissions.');setRows([])}
        else setRows(data)
      }).catch(()=>{if(active){setError('Could not load monthly admissions.');setRows([])}})
    return ()=>{active=false}
  },[open,revision,history,refreshKey])
  async function download(row,photo=false){
    if(busy)return
    setBusy(row.id);setError('')
    try{
      const file=await callStaybDriveId(photo?'monthly-photo-read':'monthly-read',row.id)
      const ext=extensions[file?.type]
      if(!ext)throw Error('Missing document')
      const bytes=Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))
      const url=URL.createObjectURL(new Blob([bytes],{type:file.type}))
      const a=document.createElement('a')
      a.href=url;a.download=(photo?'stayb-monthly-photo.':'stayb-monthly-id.')+ext
      document.body.append(a);a.click();a.remove()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    }catch{setError('Could not open the file. Try again.')}
    finally{setBusy('')}
  }
  return <details className="min-w-0 border-t border-border" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden"><span>{history?'Assigned monthly admissions':'Monthly admissions'}</span>{!history&&<span className="text-xs tabular-nums text-slate2">{count??'—'}</span>}</summary>
    {open&&<div className="pb-3 text-sm">
      <button className="min-h-11 text-xs text-slate2 underline" type="button" onClick={()=>refresh(x=>x+1)}>Refresh</button>
      {error&&<p role="alert" className="text-coral">{error}</p>}
      {!rows?<p role="status">Loading…</p>:!rows.length&&!error?<p className="text-slate2">{history?'No assigned admissions yet.':'No pending monthly admissions.'}</p>:null}
      <ul className="divide-y divide-border">
        {rows?.map(r=><li key={r.id} className="py-2">
          <div className="flex flex-wrap items-start justify-between gap-2"><p className="min-w-0 break-words"><strong>{r.full_name}</strong></p>{r.assigned&&<span className="text-xs font-semibold text-leaf">Assigned</span>}</div>
          <p className="text-xs text-slate2">{r.intake?.room?'Room '+r.intake.room+' · ':''}{date.format(new Date(r.submitted_at))}</p>
          {r.intake&&<details className="mt-1"><summary className="cursor-pointer min-h-11 py-2 text-sm text-slate2">Details</summary>
            <p className="text-slate2 break-words">WhatsApp: {r.phone} · Emergency: {r.emergency_name} · {r.emergency_phone}</p>
            <dl className="mt-2 grid gap-2 whitespace-pre-wrap break-words sm:grid-cols-2">
              {fields.filter(([k])=>r.intake[k]).map(([k,label])=><div key={k}><dt className="text-slate2">{label}</dt><dd>{r.intake[k]}</dd></div>)}
              <div><dt className="text-slate2">House rules</dt><dd>Agreed</dd></div>
            </dl><div className="flex flex-wrap gap-x-4">
              <button className={action} type="button" disabled={!!busy} onClick={()=>download(r)}>{busy===r.id?'Opening…':'Download ID'}</button>
              <button className={action} type="button" disabled={!!busy} onClick={()=>download(r,true)}>Download photo</button>
            </div>
          </details>}
          <div className="flex flex-wrap gap-x-4">
            {!r.assigned&&onAssign&&<button className="inline-flex min-h-11 items-center font-semibold text-leaf" type="button" disabled={!!busy} onClick={()=>onAssign(r)}>Assign tenant</button>}
            {!r.intake&&<button className={action} type="button" disabled={!!busy} onClick={()=>download(r)}>{busy===r.id?'Opening…':'Download ID'}</button>}
          </div>
        </li>)}
      </ul>
    </div>}
  </details>
}
