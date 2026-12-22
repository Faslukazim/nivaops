import { useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { supabase } from './lib/supabase'

const empty={title:'',body:'',category:'notice',audience:'all',media:false}
const field='mt-1 block min-w-0 w-full rounded-xl border border-border bg-white p-3 text-sm text-ink'
const primary='min-h-11 rounded-xl bg-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const categoryLabel=c=>c==='marketing'?'Greetings & marketing':'Resident notice'
const audienceLabel=a=>({all:'Both properties',stayb:'StayB',elite:'StayB Elite'})[a]
export const eligibleRecipient=(row,category)=>Boolean(row.phone && !row.duplicate && row[category]===true)
export default function AnnouncementAdmin(){
  const [visible,setVisible]=useState(false),[data,setData]=useState(null),[draft,setDraft]=useState(empty)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [query,setQuery]=useState(''),[review,setReview]=useState(false),[history,setHistory]=useState(false)
  const [readiness,setReadiness]=useState(null),[checking,setChecking]=useState(false)
  async function checkBot(){
    setChecking(true);setReadiness(null)
    try{const {data,error}=await supabase.functions.invoke('stayb-announcement-readiness',{body:{}});setReadiness(error?{state:'template_access_unavailable'}:data)}
    catch{setReadiness({state:'template_access_unavailable'})}finally{setChecking(false)}
  }
  async function run(op,payload={}){
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{
      const {data:result,error:failure}=await supabase.rpc('stayb_announcement_admin',{op,payload})
      if(failure)throw failure
      setData(result)
      if(op==='save'){setDraft(x=>({...x,id:result.saved}));setNotice('Draft saved. Nothing sent.')}
      if(op==='consent')setNotice('Permission updated.')
    }catch{setError('Could not save or load announcements. Refresh and try again.')}
    finally{setBusy(false)}
  }
  const rows=data?.rows||[], scope=rows.filter(r=>draft.audience==='all'||r.scope===draft.audience)
  const eligible=scope.filter(r=>eligibleRecipient(r,draft.category))
  const invalid=scope.filter(r=>!r.phone||r.duplicate).length
  const noConsent=scope.length-eligible.length-invalid
  const filtered=scope.filter(r=>(r.name+' '+r.building+' '+r.room+' '+(r.phone?.slice(-4)||'')).toLowerCase().includes(query.toLowerCase()))
  const change=(key,value)=>{setDraft(p=>({...p,[key]:value}));setNotice('')}
  async function permission(row,value){
    const allowed=value==='yes'?true:value==='no'?false:null
    if(allowed===true&&!window.confirm('Has '+row.name+' agreed to receive '+categoryLabel(draft.category).toLowerCase()+' from StayB on this WhatsApp number? Only confirm recorded permission.'))return
    await run('consent',{stay:row.stay,phone:row.phone,category:draft.category,allowed,verified:allowed===true})
  }
  return <section className="rounded-2xl border border-border bg-white p-4">
    <button type="button" className="flex w-full items-center justify-between gap-2 text-left font-semibold" aria-expanded={visible}
      onClick={()=>{setVisible(!visible);if(!visible)run('list')}}>Announcements <ChevronDown size={18} className={visible?'rotate-180':''}/></button>
    {visible&&<div className="mt-4 min-w-0 space-y-4 text-sm">
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {notice&&<p role="status" className="text-green-hover">{notice}</p>}
      {busy&&!data&&<p role="status">Loading current residents…</p>}
      <div className="flex items-center justify-between gap-2"><strong>New draft</strong>
        <button aria-label="Refresh current residents" type="button" disabled={busy} onClick={()=>run('list')}><RefreshCw size={19}/></button></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Type<select className={field} value={draft.category} onChange={e=>change('category',e.target.value)}><option value="notice">Resident notice</option><option value="marketing">Greetings &amp; marketing</option></select></label>
        <label>Audience<select className={field} value={draft.audience} onChange={e=>change('audience',e.target.value)}><option value="all">Both properties</option><option value="stayb">StayB</option><option value="elite">StayB Elite</option></select></label>
      </div>
      <label className="block">Draft title<input className={field} value={draft.title} maxLength={100} placeholder="Mess holiday reminder" onChange={e=>change('title',e.target.value)}/></label>
      <label className="block">Message<textarea className={field} rows={4} value={draft.body} maxLength={1024} placeholder="Dear residents…" onChange={e=>change('body',e.target.value)}/></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.media} onChange={e=>change('media',e.target.checked)}/>Include a poster (planned)</label>
      {draft.media&&<p className="text-xs text-slate2">Keep the image on your device. Image delivery will need an approved media template.</p>}
      {data&&<div className="rounded-xl bg-mist p-3">
        <p className="font-semibold">{scope.length} active residents · {eligible.length} eligible</p>
        <p className="mt-1 text-xs text-slate2">{noConsent} permission not confirmed · {invalid} numbers to review</p>
        <p className="mt-1 text-xs text-slate2">Current monthly residents only. Past tenants and short stays are not included.</p>
        <button type="button" className="mt-3 font-semibold text-tint" onClick={()=>setReview(!review)}>{review?'Hide audience':'Review audience'}</button>
        {review&&<div className="mt-3 space-y-2">
          <input type="search" className={field} aria-label="Find recipient" placeholder="Name or room" value={query} onChange={e=>setQuery(e.target.value)}/>
          <div className="max-h-72 overflow-y-auto">
            {filtered.map(r=><div key={r.stay} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-border py-2">
              <div><p className="truncate font-medium">{r.name}</p><p className="text-xs text-slate2">{r.building} · {r.room||'Room unknown'}{r.phone?' · ••••'+r.phone.slice(-4):''}</p></div>
              {r.phone&&!r.duplicate?<select aria-label={'Permission for '+r.name} className="max-w-[135px] rounded-lg border border-border bg-white p-2 text-xs" disabled={busy}
                value={r[draft.category]===true?'yes':r[draft.category]===false?'no':'unknown'} onChange={e=>permission(r,e.target.value)}><option value="unknown">Not reviewed</option><option value="yes">Opted in</option><option value="no">Opted out</option></select>:<span className="text-xs text-amber-800">{r.duplicate?'Duplicate number':'Review number'}</span>}
            </div>)}
          </div>
        </div>}
      </div>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={primary} disabled={busy||!draft.title.trim()||!draft.body.trim()||!data} onClick={()=>run('save',draft)}>Save draft</button>
        <button type="button" className="min-h-11 font-semibold text-tint" disabled={!draft.body.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(draft.body);setNotice('Message copied. Nothing sent.')}catch{setNotice('Select the message to copy it.')}}}>Copy text</button>
        {draft.id&&<button type="button" className="min-h-11 text-slate2" onClick={()=>setDraft(empty)}>New</button>}
      </div>
      <div className="border-t border-border pt-3 space-y-2">
        <button type="button" className="font-semibold text-tint min-h-11" onClick={checkBot} disabled={checking}>{checking?'Checking Meta…':'Check bot template access'}</button>
        {readiness&&<div role="status" className="text-xs text-slate2">
          {readiness.state==='verified'?<><p>StayB notification number verified. {readiness.approved.length} approved utility or marketing templates{readiness.complete?' found.':' shown; list may be incomplete.'}</p>
            {readiness.approved.length>0&&<details className="mt-2"><summary className="cursor-pointer">Approved templates</summary><ul className="mt-1 max-h-40 overflow-y-auto">{readiness.approved.map(t=><li key={t.name+t.language} className="py-1 break-all">{t.name} · {t.category} · {t.language}{t.format==='IMAGE'?' · Image':''}</li>)}</ul></details>}</>:
            <p>{readiness.state==='account_unverified'?'The template account does not yet match the StayB notification number.':readiness.state==='missing_token'?'The notification bot token is not available.':'Meta template access could not be verified.'}</p>}
        </div>}
        <p className="text-xs text-slate2">Bot sending is not enabled yet. Approved templates and confirmed recipient permission are required. Drafts are not sent.</p>
      </div>
      {data?.drafts?.length>0&&<div className="border-t border-border pt-3">
        <button type="button" className="flex w-full items-center justify-between font-semibold" aria-expanded={history} onClick={()=>setHistory(!history)}>Saved drafts · {data.drafts.length}<ChevronDown size={16}/></button>
        {history&&<div className="mt-2 divide-y divide-border">{data.drafts.map(d=><button type="button" key={d.id} className="block w-full py-3 text-left" onClick={()=>{setDraft(d);setNotice('Draft opened.')}}><span className="font-semibold">{d.title}</span><span className="block text-xs text-slate2">{categoryLabel(d.category)} · {audienceLabel(d.audience)} · Draft</span></button>)}</div>}
      </div>}
    </div>}
  </section>
}
