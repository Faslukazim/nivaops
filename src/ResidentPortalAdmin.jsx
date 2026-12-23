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
  const posting=useRef(false)
  const selected=rows?.find(r=>r.id===target)
  async function run(op){
    if(posting.current)return
    if(op!=='list'&&!selected)return
    if(op==='revoke'&&!confirm('Revoke My StayB access for '+selected.name+'?'))return
    if(op==='issue'&&selected.expires&&!confirm('Replace the current private link for '+selected.name+'?'))return
    posting.current=true;setBusy(true);setStatus('');setLink('')
    try{
      const {data,error}=await supabase.rpc('stayb_resident_portal_admin',{op,target:op==='list'?null:target})
      if(error)throw error
      setRows(data.rows??[])
      if(data.secret){setLink('https://my.staybhostels.in/#resident='+data.secret);setStatus('Private invite ready. Share only with this resident.')}
      if(op==='revoke')setStatus('Portal access revoked.')
    }catch(err){setStatus(err.message||'Could not manage access. Try again.')}
    finally{posting.current=false;setBusy(false)}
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
      {rows&&<>
        <input type="search" aria-label="Find resident for portal access" placeholder="Name, room or property" value={query} onChange={e=>setQuery(e.target.value)} className="min-h-11 w-full rounded-xl border px-3"/>
        <label className="block text-xs font-semibold">Resident
          <select value={target} onChange={e=>{setTarget(e.target.value);setLink('');setStatus('')}} className="mt-1 min-h-11 w-full rounded-xl border p-2 text-base" disabled={busy}>
            <option value="">Choose resident</option>
            {visible.map(r=><option key={r.id} value={r.id}>{r.name} · {r.building} {r.room}</option>)}
          </select>
        </label>
        {selected&&<p className="text-xs text-slate2">{selected.expires?'Access active until '+new Date(selected.expires).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'No active private invite'}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={busy||!selected} onClick={()=>run('issue')}>{selected?.expires?'Replace link':'Create invite'}</button>
          {selected?.expires&&<button type="button" disabled={busy} className="min-h-11 px-3 text-sm underline" onClick={()=>run('revoke')}>Revoke</button>}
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
