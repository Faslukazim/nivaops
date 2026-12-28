import { useEffect, useRef, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import ActionSheet from './components/ActionSheet'
import { supabase } from './lib/supabase'
import { callStaybDriveId } from './lib/staybDriveId'

const date=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'})
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}
const fields=[['room','Room number'],['email','Email'],['address','Permanent address'],['admissionDate','Joining date'],['rentDate','Rent start date'],['bloodGroup','Blood group'],['emergencyInstitution','Emergency contact’s company / institute'],['occupation','Work or studies'],['institution','Company / institute'],['title','Job title / course'],['health','Medical notes']]
const action='inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4'
export default function MonthlyAdmissionsPanel({onArchiveChange,onAssign,onLinked,count,history=false,refreshKey,standalone=false}){
  const [revision,refresh]=useState(0)
  const [events,setEvents]=useState(null)
  useEffect(()=>{
    if(!standalone||history)return
    let live=true
    supabase.rpc('stayb_archived_forms').then(({data})=>{if(live)setEvents(Array.isArray(data)?data:null)}).catch(()=>{if(live)setEvents(null)})
    return ()=>{live=false}
  },[standalone,history,revision,refreshKey])
  async function changeArchive(row,archive){
    if(busy||!events||!window.confirm((archive?'Archive the unused admission for ':'Restore the admission for ')+(row.full_name||row.name)+'? Files and history will be preserved.'))return
    setBusy(row.id);setError('');setNotice('')
    try{
      const {data,error}=await supabase.rpc('stayb_archive_monthly',{p_form:row.id,p_archive:archive,p_confirm:true,p_version:events.find(e=>e.id===row.id)?.version??'0'})
      if(error||data!==true)throw Error()
      setSelected('');setRows(null);setEvents(null);refresh(x=>x+1);onArchiveChange?.()
      setNotice(archive?'Admission archived. Restore it from Archived admissions.':'Admission restored.')
    }catch{setSelected('');setError('Change blocked. Refresh and check for a linked tenant, booking, payment or room assignment.')}
    finally{setBusy('')}
  }
  const [open,setOpen]=useState(false)
  const [rows,setRows]=useState(null)
  const [selected,setSelected]=useState('')
  const [loading,setLoading]=useState(false)

  const [error,setError]=useState('')
  const [busy,setBusy]=useState('')
  const [attachId,setAttachId]=useState(false)
  const [notice,setNotice]=useState('')
  const linking=useRef(false)
  useEffect(()=>{
    if(!open&&!standalone)return
    let active=true
    setLoading(true);setError('')
    supabase.rpc('stayb_monthly_inbox',{p_history:history})
      .then(({data,error})=>{
        if(!active)return
        if(error||!Array.isArray(data)){setError('Could not load monthly admissions.')}
        else setRows(data)
      }).catch(()=>{if(active)setError('Could not load monthly admissions.')})
      .finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[open,standalone,revision,history,refreshKey])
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
  function openRow(row){setSelected(row.id);setAttachId(false);setError('');setNotice('')}
  async function linkExisting(row){
    if(linking.current||busy||row.link_status!=='owner_review'||!row.link_candidate?.stay_id)return
    linking.current=true;setBusy('link:'+row.id);setError('')
    try{
      const {data,error}=await supabase.rpc('stayb_monthly_attach_existing',{p_form:row.id,p_stay:row.link_candidate.stay_id,p_attach_id:attachId})
      if(error)throw error
      if(!data||!['linked','already_linked'].includes(data.status))throw Error('Could not confirm the link.')
      setRows(current=>current?.filter(r=>r.id!==row.id));setSelected('');setAttachId(false)
      setNotice(data.id_linked?'Paperwork linked. ID reference attached.':data.id_preserved?'Paperwork linked. Existing ID kept.':'Paperwork linked to the existing stay.')
      refresh(v=>v+1);onLinked?.(data)
    }catch(e){setError(e.message||'Could not link paperwork. Refresh and review.')}
    finally{linking.current=false;setBusy('')}
  }
  const current=rows?.find(r=>r.id===selected)
  const content=<div className="pb-3 text-sm">
    {notice&&<p role="status" className="py-2 text-sm font-semibold text-ink">{notice}</p>}
    {!standalone&&<button className="min-h-11 text-xs text-slate2 underline" type="button" onClick={()=>refresh(x=>x+1)}>Refresh</button>}
    {error&&<div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-coral">{error}</p><button className="min-h-11 underline" onClick={()=>refresh(x=>x+1)}>Retry</button></div>}
    {loading&&!rows?<p className="py-3 text-slate2" role="status">Loading…</p>:loading?<p className="text-xs text-slate2" role="status">Refreshing…</p>:rows&&!rows.length&&!error?<p className="py-3 text-slate2">{history?'No assigned or linked admissions yet.':'No pending monthly admissions.'}</p>:null}
    <ul className="divide-y divide-border">
      {rows?.map(r=><li key={r.id} className="min-w-0 py-3"><div className="flex min-w-0 items-center gap-2">
        <p className="min-w-0 flex-1 break-words font-semibold">{r.full_name}</p>
        {!r.assigned&&r.link_status==='owner_review'&&<button className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-mist px-2 text-xs font-semibold text-ink disabled:opacity-50" type="button" disabled={!!busy} onClick={()=>openRow(r)}>Review link</button>}
        {!r.assigned&&(!r.link_status||r.link_status==='new')&&onAssign&&<button className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-mist px-2 text-xs font-semibold text-ink disabled:opacity-50" type="button" disabled={!!busy} onClick={()=>onAssign(r)}>Assign tenant</button>}
        {r.link_status!=='owner_review'&&<button className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-slate2" aria-label={'Details for '+r.full_name} type="button" onClick={()=>openRow(r)}><Ellipsis size={20} aria-hidden="true"/></button>}
        </div>
        <p className="mt-0.5 break-words text-xs text-slate2">{r.intake?.room&&r.intake.room!=='Not assigned'?'Room '+r.intake.room+' · ':''}Submitted {date.format(new Date(r.submitted_at))}</p>
        {r.intake?.admissionDate&&<p className="mt-1 text-xs text-slate2">Joining {r.intake.admissionDate}</p>}
        <p className="mt-1 text-xs font-medium text-slate2">{r.link_status==='linked'?'Linked to existing stay':r.assigned?'Assigned':r.link_status==='owner_review'?'Existing resident found':r.link_status==='owner_required'?'Existing resident · owner review required':r.link_status==='ambiguous'?'Multiple active phone matches · review identity':r.link_status==='name_mismatch'?'Existing phone · name needs review':r.link_status==='stay_changed'?'Existing stay needs review':'Awaiting tenant assignment'}</p>
      </li>)}
    </ul>
    {events?.some(e=>e.archived)&&<details className="py-2"><summary className="cursor-pointer font-semibold">Archived admissions</summary>
      {events.filter(e=>e.archived).map(e=><div key={e.id} className="flex items-center justify-between gap-2"><span>{e.name}</span><button type="button" disabled={!!busy} className={action} onClick={()=>changeArchive(e,false)}>Restore</button></div>)}
    </details>}
    <ActionSheet open={!!current} title={current?.full_name??'Admission'} subtitle="Monthly admission" onClose={()=>{if(!busy){setSelected('');setAttachId(false)}}}>
      {current&&<>
        {events&&!current.assigned&&current.link_status==='new'&&<button type="button" className={action} disabled={!!busy} onClick={()=>changeArchive(current,true)}>Archive unused admission</button>}
        {current.link_status==='linked'&&<p className="rounded-xl bg-mist px-3 py-2 text-sm">Linked to existing stay{current.linked_at?' · '+date.format(new Date(current.linked_at)):''}{current.linked_id_attached?' · ID reference attached':''}.</p>}
        {current.link_status==='owner_review'&&current.link_candidate&&<div className="space-y-3 rounded-xl border border-border bg-mist p-3">
          <div><p className="font-semibold">Existing stay · {current.link_candidate.name}</p>
            <p className="text-xs text-slate2">{current.link_candidate.property} · Room {current.link_candidate.room} · Bed {current.link_candidate.bed}</p>
            <p className="text-xs text-slate2">Joined {current.link_candidate.joined} · Name and phone match</p></div>
          <p className="text-sm">Link this submitted paperwork only. The existing room, rent, dates, identity and payments remain unchanged.</p>
          {current.link_candidate.has_paperwork&&<p className="text-xs text-slate2">Existing paperwork will be kept. This form is an additional submission.</p>}
          {current.link_candidate.has_id?<p className="text-xs text-slate2">Existing ID will be kept.</p>:<label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={attachId} disabled={!!busy} onChange={e=>setAttachId(e.target.checked)}/>Use submitted private ID as tenant ID reference</label>}
          <button type="button" className="min-h-11 w-full rounded-xl bg-ink px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={!!busy} onClick={()=>linkExisting(current)}>{busy==='link:'+current.id?'Linking…':'Confirm link paperwork'}</button>
        </div>}
        {error&&<p role="alert" className="text-coral">{error}</p>}
        <p className="break-words text-sm text-slate2">WhatsApp: {current.phone} · Emergency: {current.emergency_name} · {current.emergency_phone}</p>
        {current.intake&&<dl className="grid gap-2 whitespace-pre-wrap break-words py-2 text-sm">
          {fields.filter(([k])=>current.intake[k]&&current.intake[k]!=='Not collected').map(([k,label])=><div key={k}><dt className="text-xs text-slate2">{label}</dt><dd>{current.intake[k]}</dd></div>)}
          <div><dt className="text-xs text-slate2">House rules</dt><dd>Agreed</dd></div>
        </dl>}
        <div className="flex flex-wrap gap-x-4">
          <button className={action} type="button" disabled={!!busy} onClick={()=>download(current)}>{busy===current.id?'Opening…':'Download ID'}</button>
          {current.intake&&<button className={action} type="button" disabled={!!busy} onClick={()=>download(current,true)}>Download photo</button>}
        </div>
      </>}
    </ActionSheet>
  </div>
  if(standalone)return content
  return <details className="min-w-0 border-t border-border" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden"><span>{history?'Assigned / linked monthly admissions':'Monthly admissions'}</span>{!history&&<span className="text-xs tabular-nums text-slate2">{count??'—'}</span>}</summary>
    {open&&content}
  </details>
}
