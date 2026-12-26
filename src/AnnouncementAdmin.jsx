import AnnouncementDispatch from './AnnouncementDispatch'
import OwnerImageTest from './OwnerImageTest'
import { useState, useEffect } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { supabase } from './lib/supabase'

const posterBucket='stayb-announcement-posters'
const posterPath=id=>id+'/poster.jpg'
const posterLimit=1024*1024
// Re-encode photos into a bounded, WhatsApp-friendly JPEG, without EXIF.
async function preparePoster(file){
  if(!file?.type?.startsWith('image/')||file.type==='image/svg+xml'||file.size>20*1024*1024)throw Error('Choose a photo or image under 20 MB.')
  const url=URL.createObjectURL(file)
  try{
    const img=new Image()
    img.src=url
    await img.decode()
    if(!img.naturalWidth||!img.naturalHeight)throw Error('Invalid image')
    const scale=Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0,canvas.width,canvas.height)
    for(const quality of [0.88,0.74,0.58,0.42]){
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality))
      if(blob&&blob.size<=posterLimit)return blob
    }
    throw Error('Image is too large')
  }finally{URL.revokeObjectURL(url)}
}
const empty={title:'',body:'',category:'notice',audience:'all',recipient_group:'all',media:false}
const field='mt-1 block min-w-0 w-full rounded-xl border border-border bg-white p-3 text-sm text-ink'
const primary='min-h-11 rounded-xl bg-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const categoryLabel=c=>c==='marketing'?'Greetings':'Resident notice'
const audienceLabel=a=>({all:'Both properties',stayb:'StayB',elite:'StayB Elite'})[a]
const groupLabel=g=>({all:'Everyone',monthly:'Monthly residents',booking:'Confirmed bookings',short:'Short stays'})[g||'monthly']
const contactLabel=g=>({monthly:'Monthly',booking:'Booked',short:'Short stay'})[g||'monthly']
const displayDate=d=>d?new Date(d+'T12:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'}):''
export const eligibleRecipient=(row,category)=>Boolean(row.phone && !row.duplicate && row[category]===true)
export default function AnnouncementAdmin({visible,onVisibleChange}){
  const [data,setData]=useState(null),[draft,setDraft]=useState(empty)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [query,setQuery]=useState(''),[review,setReview]=useState(false),[history,setHistory]=useState(false)
  const [readiness,setReadiness]=useState(null),[checking,setChecking]=useState(false),[submitting,setSubmitting]=useState(false),[templateResult,setTemplateResult]=useState(null)
  const [utilityResult,setUtilityResult]=useState(null)
  const [poster,setPoster]=useState(null),[posterPreview,setPosterPreview]=useState(''),[posterDirty,setPosterDirty]=useState(false),[posterBusy,setPosterBusy]=useState(false)
  useEffect(()=>{
    if(!poster){setPosterPreview('');return}
    const url=URL.createObjectURL(poster)
    setPosterPreview(url)
    return ()=>URL.revokeObjectURL(url)
  },[poster])
  async function selectPoster(file){
    if(!file)return
    setPosterBusy(true);setError('');setNotice('')
    try{setPoster(await preparePoster(file));setPosterDirty(true);change('media',true)}
    catch{setError('Could not open this image. Try a JPG or PNG under 20 MB.')}
    finally{setPosterBusy(false)}
  }
  function newDraft(){
    setDraft(empty);setPoster(null);setPosterDirty(false);setNotice('');setError('')
  }
  async function openDraft(d){
    if(d.archived_at)return
    setDraft(d);setPoster(null);setPosterDirty(false);setError('');setNotice('Draft opened.')
    if(!d.media)return
    setPosterBusy(true)
    try{
      const {data,error}=await supabase.storage.from(posterBucket).download(posterPath(d.id))
      if(error||!data)throw Error('No poster')
      setPoster(data)
    }catch{setError('No saved poster could be opened. Add the image again or remove it from the draft.')}
    finally{setPosterBusy(false)}
  }
  async function checkBot(){
    setChecking(true);setReadiness(null);setTemplateResult(null);setUtilityResult(null)
    try{const {data,error}=await supabase.functions.invoke('stayb-announcement-readiness',{body:{}});setReadiness(error?{state:'template_access_unavailable'}:data)}
    catch{setReadiness({state:'template_access_unavailable'})}finally{setChecking(false)}
  }
  async function submitTemplates(){
    if(submitting||checking)return
    if(!window.confirm('Submit the two StayB image templates to Meta for approval? This will not send any messages to residents.'))return
    setSubmitting(true);setTemplateResult(null)
    try{
      const {data,error}=await supabase.functions.invoke('stayb-announcement-readiness',{body:{action:'submit_templates',confirmed:true}})
      if(error)throw error
      setTemplateResult(data)
    }catch{setTemplateResult({state:'request_unknown'})}
    finally{setSubmitting(false)}
  }
  async function submitUtilityTemplates(){
    if(submitting||checking||!readiness?.canSubmit)return
    if(!window.confirm('Submit the five StayB transaction templates to Meta for approval? No resident messages will be sent. Messaging automation stays off.'))return
    setSubmitting(true);setUtilityResult(null)
    try{
      const {data,error}=await supabase.functions.invoke('stayb-announcement-readiness',{body:{action:'submit_utility_templates',confirmed:true}})
      if(error)throw error
      setUtilityResult(data)
    }catch{setUtilityResult({state:'request_unknown'})}
    finally{setSubmitting(false)}
  }
  const templateLabels={stayb_resident_service_image:'Resident notice',stayb_greeting_image:'Greetings'}
  const templateStates={APPROVED:'Approved',PENDING:'Pending Meta review',SUBMITTED:'Submitted for review',REJECTED:'Rejected by Meta',REVIEW_EXISTING:'Existing template needs review',REQUEST_FAILED:'Request failed',REQUEST_UNKNOWN:'Unknown submission; check again',MISSING:'Not submitted',UNKNOWN:'Not yet verified'}
  const setupRows=templateResult?.templates||readiness?.setup||[]
  const utilityRows=utilityResult?.templates||readiness?.utilitySetup||[]
  const utilityCanSubmit=readiness?.complete&&(!utilityResult||Boolean(utilityResult.templates))&&utilityRows.some(t=>['MISSING','REQUEST_FAILED'].includes(t.status))&&!utilityRows.some(t=>t.status==='REQUEST_UNKNOWN')
  async function run(op,payload={}){
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{
      async function rpc(body){
        const {data:result,error:failure}=await supabase.rpc('stayb_announcement_admin',{op,payload:body})
        if(failure)throw failure
        setData(result)
        return result
      }
      if(op==='save'){
        // Create the draft before uploading, including poster-only drafts.
        // A failed upload remains a draft, never an eligible message to send.
        const result=await rpc(payload)
        const id=result.saved
        setDraft(x=>({...x,id}))
        if(posterDirty){
          if(payload.media&&poster){
            const {error:uploadError}=await supabase.storage.from(posterBucket).upload(posterPath(id),poster,{contentType:'image/jpeg',upsert:true,cacheControl:'0'})
            if(uploadError){setError('Draft saved, but the poster upload failed. Keep the image selected and tap Save draft to retry.');return}
          }else{
            const {error:removeError}=await supabase.storage.from(posterBucket).remove([posterPath(id)])
            if(removeError){setError('Draft saved, but the poster could not be removed. Tap Save draft to retry.');return}
          }
          setPosterDirty(false)
        }
        setNotice('Draft saved. Nothing sent.')
      }else await rpc(payload)
      if(op==='consent')setNotice('Permission updated.')
    }catch{setError('Could not save or load announcements. Refresh and try again.')}
    finally{setBusy(false)}
  }
  async function removeSavedPoster(d){
    if(busy||posterBusy||d.poster_removed_at)return
    if(!window.confirm((d.archived_at?'Retry deleting the saved poster for ':'Archive and permanently delete the saved poster for ')+d.title+'? The title and message history will be kept.'))return
    setBusy(true);setError('');setNotice('')
    try{
      const archive=await supabase.rpc('stayb_announcement_admin',{op:'archive_poster',payload:{id:d.id,confirmed:true}})
      if(archive.error)throw archive.error
      setData(archive.data)
      if(draft.id===d.id)newDraft()
      const {error:removeError}=await supabase.storage.from(posterBucket).remove([posterPath(d.id)])
      if(removeError)throw removeError
      const finish=await supabase.rpc('stayb_announcement_admin',{op:'finish_poster_cleanup',payload:{id:d.id}})
      if(finish.error)throw finish.error
      setData(finish.data)
      setNotice('Poster deleted. Announcement history kept.')
    }catch{setError('Poster cleanup was not confirmed. Refresh saved drafts and retry; no other files were removed.')}
    finally{setBusy(false)}
  }
  const rows=data?.rows||[], propertyScope=rows.filter(r=>draft.audience==='all'||r.scope===draft.audience)
  const scope=propertyScope.filter(r=>(draft.recipient_group||'monthly')==='all'||(r.source||'monthly')===(draft.recipient_group||'monthly'))
  const eligible=scope.filter(r=>eligibleRecipient(r,draft.category))
  const invalid=scope.filter(r=>!r.phone||r.duplicate).length
  const noConsent=scope.filter(r=>r.phone&&!r.duplicate&&r[draft.category]==null).length
  const optedOut=scope.filter(r=>r.phone&&!r.duplicate&&r[draft.category]===false).length
  const filtered=scope.filter(r=>(r.name+' '+r.building+' '+r.room+' '+(r.phone?.slice(-4)||'')).toLowerCase().includes(query.toLowerCase()))
  const saved=data?.drafts?.find(d=>d.id===draft.id)
  const sameDraft=saved&&['category','audience','recipient_group','title','body','media'].every(k=>draft[k]===saved[k])
  const change=(key,value)=>{setDraft(p=>({...p,[key]:value}));setNotice('')}
  async function permission(row,value){
    const allowed=value==='yes'?true:value==='no'?false:null
    if(allowed===true&&!window.confirm('Has '+row.name+' agreed to receive '+categoryLabel(draft.category).toLowerCase()+' from StayB on this WhatsApp number? Only confirm recorded permission.'))return
    await run('consent',{stay:row.stay,source:row.source||'monthly',phone:row.phone,category:draft.category,allowed,verified:allowed===true})
  }
  return <section className="rounded-2xl border border-border bg-white p-4">
    <button type="button" className="flex w-full items-center justify-between gap-2 text-left font-semibold" aria-expanded={visible}
      onClick={()=>{onVisibleChange(!visible);if(!visible)run('list')}}>Announcements <ChevronDown size={18} className={visible?'rotate-180':''}/></button>
    {visible&&<div className="mt-4 min-w-0 space-y-4 text-sm">
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {notice&&<p role="status" className="text-green-hover">{notice}</p>}
      {busy&&!data&&<p role="status">Loading current residents…</p>}
      <div className="flex items-center justify-between gap-2"><strong>New draft</strong>
        <button aria-label="Refresh current residents" type="button" disabled={busy} onClick={()=>run('list')}><RefreshCw size={19}/></button></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Type<select className={field} value={draft.category} onChange={e=>change('category',e.target.value)}><option value="notice">Resident notice</option><option value="marketing">Greetings</option></select></label>
        <label>Audience<select className={field} value={draft.audience} onChange={e=>change('audience',e.target.value)}><option value="all">Both properties</option><option value="stayb">StayB</option><option value="elite">StayB Elite</option></select></label>
      </div>
      <label className="block">Recipients<select className={field} value={draft.recipient_group||'monthly'} onChange={e=>change('recipient_group',e.target.value)}>{['all','monthly','booking','short'].map(g=><option key={g} value={g}>{groupLabel(g)}</option>)}</select></label>
      <label className="block">Draft title<input className={field} value={draft.title} maxLength={100} placeholder="Mess holiday reminder" onChange={e=>change('title',e.target.value)}/></label>
      <label className="block">{draft.media?'Draft notes':'Message'} {draft.media&&<span className="text-slate2">(optional)</span>}<textarea className={field} rows={4} value={draft.body} maxLength={1024} placeholder={draft.media?'Internal notes · WhatsApp uses the approved caption':'Dear residents…'} onChange={e=>change('body',e.target.value)}/></label>
      <div className="space-y-2">
        <label className="block">Poster <span className="text-slate2">(optional)</span>
          <input type="file" accept="image/*" className={field+" max-w-full file:mr-2 file:rounded-lg file:border-0 file:bg-mist file:px-3 file:py-2 file:text-sm"} disabled={busy||posterBusy}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';selectPoster(file)}}/>
        </label>
        {posterBusy&&<p role="status" className="text-xs text-slate2">Opening image…</p>}
        {posterPreview&&<img src={posterPreview} alt="Announcement poster preview" className="max-h-56 max-w-full rounded-xl border border-border object-contain"/>}
        {draft.media&&<button type="button" disabled={busy||posterBusy} className="text-sm font-medium text-red-700" onClick={()=>{setPoster(null);setPosterDirty(true);change('media',false)}}>Remove poster</button>}
        <p className="text-xs text-slate2">Saved temporarily with the draft. Delete the stored poster from saved announcements when it’s no longer needed.</p>
      </div>
      {data&&<div className="rounded-xl bg-mist p-3">
        <p className="font-semibold">{scope.length} contacts · {eligible.length} eligible</p>
        <p className="mt-1 text-xs text-slate2">{noConsent} permission not confirmed · {invalid} numbers to review{optedOut>0?' · '+optedOut+' opted out':''}</p>
        <p className="mt-1 text-xs text-slate2">{['monthly','booking','short'].map(g=>propertyScope.filter(r=>(r.source||'monthly')===g).length+' '+contactLabel(g).toLowerCase()).join(' · ')}. Past tenants excluded.</p>
        <button type="button" className="mt-3 font-semibold text-tint" onClick={()=>setReview(!review)}>{review?'Hide audience':'Review audience'}</button>
        {review&&<div className="mt-3 space-y-2">
          <input type="search" className={field} aria-label="Find recipient" placeholder="Name or room" value={query} onChange={e=>setQuery(e.target.value)}/>
          <div className="max-h-72 overflow-y-auto">
            {filtered.map(r=><div key={(r.source||'monthly')+r.stay} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-border py-2">
              <div><p className="truncate font-medium">{r.name}</p><p className="text-xs text-slate2">{contactLabel(r.source)} · {r.building}{r.room?' · '+r.room:''}{r.source==='booking'&&r.arrival?' · Joins '+displayDate(r.arrival):''}{r.source==='short'&&r.checkout?' · Out '+displayDate(r.checkout):''}{r.phone?' · ••••'+r.phone.slice(-4):''}</p></div>
              {r.phone&&!r.duplicate?<select aria-label={'Permission for '+r.name} className="max-w-[135px] rounded-lg border border-border bg-white p-2 text-xs" disabled={busy}
                value={r[draft.category]===true?'yes':r[draft.category]===false?'no':'unknown'} onChange={e=>permission(r,e.target.value)}><option value="unknown">Not reviewed</option><option value="yes">Opted in</option><option value="no">Opted out</option></select>:<span className="text-xs text-amber-800">{r.duplicate?'Duplicate number':'Review number'}</span>}
            </div>)}
          </div>
        </div>}
      </div>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={primary} disabled={busy||posterBusy||!draft.title.trim()||(!draft.body.trim()&&!poster)||!data||(draft.media&&!poster)} onClick={()=>run('save',draft)}>{busy?'Saving…':'Save draft'}</button>
        {draft.body.trim()&&<button type="button" className="min-h-11 font-semibold text-tint" onClick={async()=>{try{await navigator.clipboard.writeText(draft.body);setNotice('Message copied. Nothing sent.')}catch{setNotice('Select the message to copy it.')}}}>Copy text</button>}
        {draft.id&&<button type="button" className="min-h-11 text-slate2" disabled={busy||posterBusy} onClick={newDraft}>New</button>}
      </div>
      <div className="border-t border-border pt-3 space-y-2">
        <button type="button" className="font-semibold text-tint min-h-11" onClick={checkBot} disabled={checking||submitting}>{checking?'Checking Meta…':'Check bot template access'}</button>
        {readiness?.state==='verified'&&readiness.canSubmit&&<details><summary className="cursor-pointer">Single test · Abid only</summary><OwnerImageTest/></details>}
        {readiness&&<div role="status" className="text-xs text-slate2">
          {readiness.state==='verified'?<><p>StayB notification number verified. {readiness.approved.length} approved templates{readiness.complete?' found.':' shown; list may be incomplete.'}</p>
            {readiness.approved.length>0&&<details className="mt-2"><summary className="cursor-pointer">Approved templates</summary><ul className="mt-1 max-h-40 overflow-y-auto">{readiness.approved.map(t=><li key={t.name+t.language} className="py-1 break-all">{t.name} · {t.category} · {t.language}{t.format==='IMAGE'?' · Image':''}</li>)}</ul></details>}</>:
            <p>{readiness.state==='account_unverified'?'The template account does not yet match the StayB notification number.':readiness.state==='missing_token'?'The notification bot token is not available.':readiness.state==='meta_permission_denied'?'Meta denied template access. Check the WhatsApp Business Management permission.':readiness.state==='meta_token_invalid'?'Meta reports an invalid or expired bot token.':readiness.state==='meta_account_access_failed'?'Meta could not access the bot’s WhatsApp Business account.': 'Meta template access could not be verified.'}</p>}
          {readiness.stage&&<p className="mt-1">Check: {readiness.stage}{readiness.code?' · Meta code '+readiness.code:''}</p>}
        </div>}
        {readiness?.state==='verified'&&readiness.canSubmit&&<div className="rounded-xl bg-mist p-3 space-y-2">
          <p className="font-semibold">Announcement templates</p>
          <p className="text-xs text-slate2">Two reusable image templates with fixed text. Meta approval is required once.</p>
          <details className="text-xs text-slate2"><summary className="cursor-pointer">Template wording</summary>
            <p className="mt-2"><strong>Resident notice:</strong> StayB resident service notice. Please see the attached update regarding your stay.</p>
            <p className="mt-2"><strong>Greetings:</strong> A message from StayB Hostels.</p>
          </details>
          {setupRows.length>0&&<ul className="space-y-1 text-xs" aria-live="polite">{setupRows.map(t=><li key={t.name}><strong>{templateLabels[t.name]||t.name}</strong> · {templateStates[t.status]||t.status}{t.stage?' · '+t.stage:''}{t.code?' (Meta '+t.code+')':''}</li>)}</ul>}
          {templateResult&&!templateResult.templates&&<p role="alert" className="text-xs text-amber-800">{templateResult.state==='app_unverified'?'Could not verify the bot app for sample upload.':'Template submission could not be confirmed. Check access again before retrying.'}</p>}
          <button type="button" className={primary} disabled={submitting||checking||setupRows.length===2&&setupRows.every(t=>!['REQUEST_FAILED'].includes(t.status))} onClick={submitTemplates}>{submitting?'Submitting to Meta…':'Submit both templates for approval'}</button>
          <p className="text-xs text-slate2">For approval only. No resident message or campaign is sent.</p>
        </div>}
        {readiness?.state==='verified'&&readiness.canSubmit&&readiness.utilityCatalog?.length>0&&<div className="rounded-xl bg-mist p-3 space-y-2">
          <p className="font-semibold">Future transaction templates</p>
          <p className="text-xs text-slate2">Booking, check-in, receipt, rent and checkout. Template approval only. Transaction automation stays off.</p>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">Review template wording and sample fields</summary>
            <div className="mt-2 space-y-3">{readiness.utilityCatalog.map(t=><div key={t.name}><p className="font-semibold">{t.label}</p><p className="mt-1">{t.body}</p><p className="mt-1 text-slate2">Fictional examples: {t.examples?.join(' · ')}{t.buttonLabel?' · private portal button: '+t.buttonLabel:''}</p></div>)}</div>
          </details>
          {utilityRows.length>0&&<ul className="space-y-1 text-xs" aria-live="polite">{utilityRows.map(t=><li key={t.name}><strong>{readiness.utilityCatalog.find(d=>d.name===t.name)?.label||t.name}</strong> · {templateStates[t.status]||t.status}{t.stage?' · '+t.stage:''}{t.code?' (Meta '+t.code+')':''}</li>)}</ul>}
          {utilityResult&&!utilityResult.templates&&<p role="alert" className="text-xs text-amber-800">Template submission could not be confirmed. Check access again before retrying.</p>}
          {!readiness.complete&&<p className="text-xs text-amber-800">Template list is incomplete. Check access again before submitting.</p>}
          <button type="button" className={primary} disabled={submitting||checking||!utilityCanSubmit} onClick={submitUtilityTemplates}>{submitting?'Submitting to Meta…':'Submit utility templates for approval'}</button>
        </div>}
        <p className="text-xs text-slate2">Saving sends nothing. Check bot template access to unlock owner review.</p>
      </div>
      {saved&&readiness?.canSubmit&&!busy&&!posterBusy&&<AnnouncementDispatch key={saved.id+saved.updated_at+String(sameDraft)+String(posterDirty)} saved={saved} poster={poster} preview={posterPreview} canReview={sameDraft&&!posterDirty&&Boolean(poster&&posterPreview&&draft.media)}/>}
      {data?.drafts?.length>0&&<div className="border-t border-border pt-3">
        <button type="button" className="flex w-full items-center justify-between font-semibold" aria-expanded={history} onClick={()=>setHistory(!history)}>Saved announcements · {data.drafts.length}<ChevronDown size={16}/></button>
        {history&&<div className="mt-2 divide-y divide-border">{data.drafts.map(d=><div key={d.id} className="flex flex-wrap items-center gap-x-3 py-2">
          <div className="min-w-0 flex-1">
            {d.archived_at?<p className="break-words font-semibold">{d.title}</p>:<button type="button" className="min-h-11 break-words text-left font-semibold" disabled={busy||posterBusy} onClick={()=>openDraft(d)}>{d.title}</button>}
            <p className="text-xs text-slate2">{categoryLabel(d.category)} · {audienceLabel(d.audience)} · {groupLabel(d.recipient_group)} · {d.poster_removed_at?'Poster deleted':d.archived_at?'Cleanup pending':'Draft'}</p>
            {d.archived_at&&d.body&&<details className="mt-1 text-xs text-slate2"><summary>Message</summary><p className="mt-1 whitespace-pre-wrap break-words">{d.body}</p></details>}
          </div>
          {(d.media||d.archived_at)&&!d.poster_removed_at&&<button type="button" className="min-h-11 shrink-0 text-xs font-semibold text-red-700" disabled={busy||posterBusy} onClick={()=>removeSavedPoster(d)}>{d.archived_at?'Retry cleanup':'Delete poster'}</button>}
        </div>)}</div>}
      </div>}
    </div>}
  </section>
}
