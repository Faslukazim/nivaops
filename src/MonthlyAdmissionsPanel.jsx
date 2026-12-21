import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { callStaybDriveId } from './lib/staybDriveId'

const link='https://book.staybhostels.in/?stay=monthly'
const date=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'})
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}
const fields=[['room','Room number'],['email','Email'],['address','Permanent address'],['admissionDate','Date of admission'],['rentDate','Rent date'],['bloodGroup','Blood group'],['emergencyInstitution','Emergency contact’s company / institute'],['occupation','Work or studies'],['institution','Company / institute'],['title','Job title / course'],['health','Medical notes']]
const action='inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4'
export default function MonthlyAdmissionsPanel(){
  const [open,setOpen]=useState(false)
  const [rows,setRows]=useState(null)
  const [revision,refresh]=useState(0)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState('')
  useEffect(()=>{
    if(!open)return
    let active=true
    setRows(null);setError('')
    supabase.from('stayb_monthly_admissions')
      .select('id,full_name,phone,emergency_name,emergency_phone,submitted_at,intake')
      .not('submitted_at','is',null).order('submitted_at',{ascending:false}).limit(50)
      .then(({data,error})=>{
        if(!active)return
        if(error){setError('Could not load monthly admissions.');setRows([])}
        else setRows(data??[])
      },()=>{if(active){setError('Could not load monthly admissions.');setRows([])}})
    return ()=>{active=false}
  },[open,revision])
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
    <summary className="cursor-pointer py-3 text-sm font-semibold">Monthly admissions</summary>
    {open&&<div className="pb-3 text-sm">
      <p className="text-slate2">Share this link after agreeing the stay.</p>
      <div className="flex flex-wrap gap-x-5">
        <button className={action} type="button" onClick={async()=>{try{await navigator.clipboard.writeText(link);setMessage('Link copied.')}catch{setMessage(link)}}}>Copy form link</button>
        <button className={action} type="button" onClick={()=>refresh(x=>x+1)}>Refresh</button>
      </div>
      {message&&<p role="status" className="break-all">{message}</p>}
      {error&&<p role="alert" className="text-coral">{error}</p>}
      {!rows?<p role="status">Loading…</p>:!rows.length&&!error?<p className="text-slate2">No monthly admissions yet.</p>:null}
      <ul className="divide-y divide-border">
        {rows?.map(r=><li key={r.id} className="py-2">
          <p><strong>{r.full_name}</strong> · {r.phone}</p>
          <p className="text-slate2">Emergency: {r.emergency_name} · {r.emergency_phone}</p>
          <p className="text-slate2">{date.format(new Date(r.submitted_at))}</p>
          {r.intake&&<details className="mt-2"><summary className="cursor-pointer font-semibold">Admission details</summary>
            <dl className="mt-2 grid gap-2 whitespace-pre-wrap break-words sm:grid-cols-2">
              {fields.filter(([k])=>r.intake[k]).map(([k,label])=><div key={k}><dt className="text-slate2">{label}</dt><dd>{r.intake[k]}</dd></div>)}
              <div><dt className="text-slate2">House rules</dt><dd>Agreed</dd></div>
            </dl>
          </details>}
          <div className="flex flex-wrap gap-x-4">
            <button className={action} type="button" disabled={!!busy} onClick={()=>download(r)}>{busy===r.id?'Opening…':'Download ID'}</button>
            {r.intake&&<button className={action} type="button" disabled={!!busy} onClick={()=>download(r,true)}>Download photo</button>}
          </div>
        </li>)}
      </ul>
    </div>}
  </details>
}
