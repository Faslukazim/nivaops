import {useState,useRef} from 'react'
import {supabase} from './lib/supabase'

const action='min-h-11 rounded-xl bg-[#065e36] px-3 text-sm font-semibold text-white disabled:opacity-50'

export default function ResidentPortalAdmin(){
  const [rows,setRows]=useState(null)
  const [target,setTarget]=useState('')
  const [query,setQuery]=useState('')
  const [link,setLink]=useState('')
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const [isOwner,setIsOwner]=useState(false)
  const [googleEnabled,setGoogleEnabled]=useState(false)
  const posting=useRef(false)
  const selected=rows?.find(r=>r.id===target)
  async function run(op){
    if(posting.current)return
    if(op!=='list'&&!selected)return
    if(op==='revoke'&&!confirm('Revoke My StayB and Google access for '+selected.name+'?'))return
    if(op==='approve_google'&&!isOwner)return
    if(op==='approve_google'&&!confirm('Confirm '+selected.googleEmail+' belongs to '+selected.name+'? This grants private access to their current stay.'))return
    if(op==='issue'&&selected.expires&&!confirm('Replace the current private link for '+selected.name+'?'))return
    posting.current=true;setBusy(true);setStatus('');setLink('')
    try{
      const {data,error}=op==='approve_google'
        ? await supabase.rpc('stayb_approve_resident_google',{target,expected_email:selected.googleEmail,expected_requested_at:selected.googleRequestedAt})
        : await supabase.rpc('stayb_resident_portal_admin',{op,target:op==='list'?null:target})
      if(error)throw error
      setRows(data.rows??[]);setIsOwner(data.canApproveGoogle===true);setGoogleEnabled(data.googleEnabled===true)
      if(data.secret){setLink('https://my.staybhostels.in/#resident='+data.secret);setStatus('Private invite ready. Share only with this resident.')}
      if(op==='revoke')setStatus('Portal and Google access revoked.')
      if(op==='approve_google')setStatus('Google account approved.')
    }catch(err){setStatus(err.message||'Could not manage access. Try again.')}
    finally{posting.current=false;setBusy(false)}
  }
  async function toggleGoogle(){
    if(!isOwner||posting.current)return
    if(!confirm(googleEnabled?'Disable Google resident access? Existing private invites will still work.':'Enable Google resident access? Verify Google sign-in first.'))return
    posting.current=true;setBusy(true);setStatus('')
    try{const {data,error}=await supabase.rpc('stayb_set_resident_google_enabled',{enabled_value:!googleEnabled,confirmed:true})
      if(error)throw error
      setGoogleEnabled(data===true);setStatus(data?'Google resident access enabled.':'Google resident access disabled.')
    }catch(e){setStatus(e.message||'Could not change access.')}finally{posting.current=false;setBusy(false)}
  }
  async function copy(){
    if(!link||!selected)return
    const draft='Hi '+selected.name+', welcome to '+selected.building+'! Use this private My StayB link to view your stay details, Wi-Fi when available, and meals if included. Please keep the link private.\n'+link
    try{await navigator.clipboard.writeText(draft);setStatus('Welcome message copied. Send privately to the intended resident.')}
    catch{setStatus('Copy the private link manually.')}
  }
  const visible=(rows??[]).filter(r=>[r.name,r.building,r.room].join(' ').toLowerCase().includes(query.toLowerCase()))
  return <details className="border-b border-border pb-2" onToggle={e=>{if(e.currentTarget.open&&!rows)run('list');else if(!e.currentTarget.open)setLink('')}}>
    <summary className="cursor-pointer min-h-11 py-3 text-sm font-semibold">Resident portal</summary>
    <div className="space-y-3 text-sm">
      <p className="text-xs text-slate2">Create a private My StayB link after tenant assignment. Access is independent of meal plans and ends at checkout.</p>
      {busy&&<p role="status" className="text-xs text-slate2">Working…</p>}
      {rows&&<>{isOwner&&<div className="rounded-xl border border-border p-3 space-y-2"><p className="font-semibold">Google resident access · {googleEnabled?'Enabled':'Pilot only'}</p><p className="text-xs text-slate2">Test Google sign-in before enabling private stay access.</p><a href="https://my.staybhostels.in/?google_test=1" target="_blank" rel="noopener noreferrer" className="block min-h-11 text-sm underline">Test Google sign-in</a><button type="button" disabled={busy} className={action} onClick={toggleGoogle}>{googleEnabled?'Disable Google access':'Enable Google access'}</button></div>}{isOwner&&<p className="text-xs font-medium text-slate2">{rows.filter(r=>r.googleStatus==='pending').length} Google connections awaiting approval</p>}
        <input type="search" aria-label="Find resident for portal access" placeholder="Name, room or property" value={query} onChange={e=>setQuery(e.target.value)} className="min-h-11 w-full rounded-xl border px-3"/>
        <label className="block text-xs font-semibold">Resident
          <select value={target} onChange={e=>{setTarget(e.target.value);setLink('');setStatus('')}} className="mt-1 min-h-11 w-full rounded-xl border p-2 text-base" disabled={busy}>
            <option value="">Choose resident</option>
            {visible.map(r=><option key={r.id} value={r.id}>{r.name} · {r.building} {r.room}{r.googleStatus==='pending'?' · Approve Google':r.googleStatus==='approved'?' · Connected':''}</option>)}
          </select>
        </label>
        {isOwner&&selected?.googleStatus==='pending'&&<div className="rounded-xl border border-border bg-mist p-3 space-y-2"><p className="break-all text-sm font-semibold">{selected.googleEmail}</p><p className="text-xs text-slate2">Verify this Google email with the resident before approving private stay access.</p><button type="button" className={action} disabled={busy} onClick={()=>run('approve_google')}>Approve Google</button></div>}
        {isOwner&&selected?.googleStatus==='approved'&&<p className="break-all text-xs text-slate2">Google connected · {selected.googleEmail}</p>}
        {selected&&<p className="text-xs text-slate2">{selected.expires?'Access active until '+new Date(selected.expires).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'No active private invite'}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={busy||!selected} onClick={()=>run('issue')}>{selected?.expires?'Replace link':'Create invite'}</button>
          {(selected?.expires||['pending','approved'].includes(selected?.googleStatus))&&<button type="button" disabled={busy} className="min-h-11 px-3 text-sm underline" onClick={()=>run('revoke')}>Revoke access</button>}
          <button type="button" className="min-h-11 px-2 text-xs underline" disabled={busy} onClick={()=>run('list')}>Refresh</button>
        </div>
      </>}
      {!rows&&!busy&&<button type="button" onClick={()=>run('list')} className="min-h-11 underline">Retry</button>}
      {link&&<><input readOnly aria-label="Private resident invite link" value={link} onFocus={e=>e.target.select()} className="min-h-11 w-full rounded-xl border p-2 text-sm"/><button type="button" onClick={copy} className={action}>Copy welcome message</button></>}
      {status&&<p role="status" className="text-xs text-slate2">{status}</p>}
    </div>
  </details>
}

export function ResidentInviteButton({resident}){
  const [link,setLink]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const posting=useRef(false)
  async function copyWelcome(){
    if(posting.current||!resident?.occupancyId)return
    posting.current=true;setBusy(true);setMessage('')
    try{
      let url=link
      if(!url){
        const {data,error}=await supabase.rpc('stayb_resident_portal_admin',{op:'issue',target:resident.occupancyId})
        if(error)throw error
        if(!data?.secret)throw Error('Could not issue private invite.')
        url='https://my.staybhostels.in/#resident='+data.secret
        setLink(url)
      }
      const draft='Hi '+resident.name+', welcome to '+(resident.propertyName||'StayB')+'! Use this private My StayB link for your stay details, Wi-Fi when available, and meals if included. Keep this link private.\n'+url
      await navigator.clipboard.writeText(draft);setMessage('Welcome copied. Share privately.')
    }catch(err){setMessage(err.message||'Could not copy invite.')}
    finally{posting.current=false;setBusy(false)}
  }
  return <div className="min-w-0">
    <button type="button" disabled={busy} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold disabled:opacity-50" onClick={copyWelcome}>{busy?'Creating…':link?'Copy welcome again':'Copy portal welcome'}</button>
    {message&&<p role="status" className="text-xs text-slate2">{message}</p>}
    {link&&message!=='Welcome copied. Share privately.'&&<input aria-label="Private resident invite" readOnly value={link} onFocus={e=>e.target.select()} className="mt-1 w-full rounded-xl border p-2 text-xs"/>}
  </div>
}
