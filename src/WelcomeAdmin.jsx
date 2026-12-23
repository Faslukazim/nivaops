import {useRef,useState} from 'react'
import {Wifi} from 'lucide-react'
import {supabase} from './lib/supabase'

const field='min-h-11 w-full rounded-xl border border-border px-3 text-base'
const action='min-h-11 rounded-xl bg-[#065e36] px-3 text-sm font-semibold text-white disabled:opacity-50'
export default function WelcomeAdmin(){
  const [data,setData]=useState(null),[scope,setScope]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  const [roomConfirm,setRoomConfirm]=useState(false)
  const form=useRef(null),posting=useRef(false)
  const selected=data?.scopes?.find(row=>row.scope===scope)
  function clear(){
    form.current?.reset()
    setRoomConfirm(false)
  }
  async function run(op,extra={}){
    if(posting.current)return
    posting.current=true;setBusy(true);setNotice('')
    try{
      const {data:result,error}=await supabase.rpc('stayb_welcome_admin',{op,...extra})
      if(error||!result?.scopes)throw Error('Request failed')
      setData(result)
      if(op==='save')setNotice('Wi-Fi details saved for this area. No messages sent.')
      if(op==='disable')setNotice('Wi-Fi details hidden from residents in this area.')
    }catch{
      // Do not render errors that could echo sensitive request values.
      setNotice(op==='list'?'Could not load Wi-Fi settings. Only the StayB owner has access.':'Could not confirm the change. Refresh and check before trying again.')
    }finally{
      clear();posting.current=false;setBusy(false)
    }
  }
  async function save(e){
    e.preventDefault()
    if(!selected||busy||posting.current||!roomConfirm)return
    const fields=new FormData(e.currentTarget)
    const ssid=String(fields.get('ssid')??''),password=String(fields.get('wifi')??'')
    const rooms=selected.rooms||[]
    if(selected.scope!=='stayb_all'&&!rooms.length)return
    if(!confirm('Save Wi-Fi details for '+selected.label+'? Eligible active residents in '+(selected.scope==='stayb_all'?'this building':'the listed rooms')+' can reveal them in their private portal. No messages will be sent.'))return
    // Credentials are transient only. Never put them in React state, logging or storage.
    clear()
    await run('save',{scope_key:selected.scope,ssid,network_password:password,confirmed_bindings:rooms,confirmed:true})
  }
  async function disable(){
    if(!selected||busy||posting.current||!confirm('Hide the Wi-Fi details for '+selected.label+' from resident access? Anyone who already copied the password may still know it.'))return
    await run('disable',{scope_key:selected.scope,confirmed:true})
  }
  return <details className="border-b border-border pb-2" onToggle={e=>{clear();if(e.currentTarget.open)run('list');else{setScope('');setNotice('')}}}>
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold"><Wifi size={17} aria-hidden="true"/>Resident Wi-Fi</summary>
    <div className="space-y-3 py-2 text-sm">
      <p className="text-xs text-slate2">Owner only. Existing credentials are never shown here. Enter new details for an area, or hide them from the private resident portal.</p>
      {data?.unmapped_elite_rooms?.length>0&&<p role="alert" className="rounded-xl bg-amber-50 p-2 text-xs text-amber-800">Unmapped Elite rooms: {data.unmapped_elite_rooms.join(', ')}. Wi-Fi will not be shared with these rooms.</p>}
      <button type="button" className="min-h-11 text-xs underline" disabled={busy} onClick={()=>run('list')}>{busy?'Checking…':'Refresh areas'}</button>
      {data&&<>
        <label className="block text-xs font-semibold">Area<select value={scope} onChange={e=>{clear();setScope(e.target.value);setNotice('')}} disabled={busy} className={'mt-1 '+field}>
          <option value="">Choose area</option>
          {data.scopes.map(row=><option key={row.scope} value={row.scope}>{row.label} · {row.configured?'Configured':'Not enabled'}</option>)}
        </select></label>
        {selected&&<form ref={form} onSubmit={save} className="space-y-3 rounded-xl bg-mist p-3" autoComplete="off">
          <p className="font-semibold">{selected.label}</p>
          <p className="text-xs text-slate2">{selected.configured?'Configured. Enter both fields to replace.':'No active Wi-Fi details.'}</p>
          {selected.configured&&!selected.mapping_current&&<p className="text-xs text-amber-800">Room mapping changed. Newly mapped or renamed rooms cannot receive the old details until you confirm again.</p>}
          <p className="text-xs text-slate2">{selected.scope==='stayb_all'?'All active rooms in StayB.':selected.rooms.length?'Confirmed floor labels: '+selected.rooms.map(r=>r.label).join(', '):'No unambiguous active rooms. Check room labels first.'}</p>
          <label className="block text-xs font-semibold">Wi-Fi network (SSID)<input name="ssid" required maxLength={32} autoComplete="off" spellCheck={false} autoCapitalize="none" className={'mt-1 '+field}/></label>
          <label className="block text-xs font-semibold">Wi-Fi password<input name="wifi" type="password" required maxLength={128} autoComplete="new-password" spellCheck={false} autoCapitalize="none" className={'mt-1 '+field}/></label>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={roomConfirm} onChange={e=>setRoomConfirm(e.target.checked)}/><span>I confirm this credential belongs to {selected.scope==='stayb_all'?'StayB as a whole':'this floor and the listed rooms'}.</span></label>
          <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy||!roomConfirm||(selected.scope!=='stayb_all'&&!selected.rooms.length)} className={action}>Save Wi-Fi</button>
          {selected.configured&&<button type="button" disabled={busy} onClick={disable} className="min-h-11 px-2 text-xs font-semibold text-red-700 underline">Hide details</button>}</div>
          <p className="text-xs text-slate2">Checkout removes the portal access. A password already copied by a resident cannot be taken back; rotate the router password when necessary.</p>
        </form>}
      </>}
      {notice&&<p role="status" className="text-xs text-slate2">{notice}</p>}
    </div>
  </details>
}
