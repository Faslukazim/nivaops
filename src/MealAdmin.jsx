import {useState} from 'react'
import {ChevronDown} from 'lucide-react'
import {supabase} from './lib/supabase'
import ResidentPortalAdmin from './ResidentPortalAdmin'
import WelcomeAdmin from './WelcomeAdmin'

const btn='rounded-xl bg-[#065e36] text-white px-4 py-3 font-semibold disabled:opacity-50'
export default function MealAdmin({propertyId,inMenu=false,canManageWelcome=false,canMeals=true,canResidentAccess=true}){
  const [data,set]=useState(null)
  const [pending,edit]=useState({})
  const [busy,wait]=useState(false)
  const [invite,show]=useState(null)
  const [notice,say]=useState('')
  const [search,find]=useState('')
  const [target,choose]=useState('kitchen')
  if(!['ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'].includes(propertyId))return null
  const rows=data?.rows||[]
  const visible=rows.filter(r=>(r.name+' '+r.building+' '+r.room).toLowerCase().includes(search.toLowerCase()))
  const selected=rows.find(r=>r.id===target)
  const expires=selected?.expires || (target==='kitchen' && data?.kitchen)
  const dirty=Object.keys(pending).length>0
  async function run(op){
    if(busy)return
    if(op==='plans'&&!confirm('Save changes for '+Object.keys(pending).length+' residents? Removing meals also revokes their links.'))return
    if(expires && ['issue','revoke'].includes(op) && !confirm('Disable the current link for '+(selected?.name||'the shared kitchen')+'?'))return
    wait(true);say('');show(null)
    try{
      const {data:result,error}=await supabase.rpc('stayb_meal_admin',{op,target,changes:pending})
      if(error)throw error
      const {secret,...roster}=result
      set(roster)
      if(op==='plans'){edit({});choose('kitchen');say('Meal plans saved.')}
      if(op==='revoke')say('Link revoked.')
      if(secret)show('https://'+(target==='kitchen'?'kitchen':'my')+'.staybhostels.in/#pass='+secret)
    }catch(e){say(e.message||'Could not load meal plans.')}
    finally{wait(false)}
  }
  return <details className={inMenu?"group rounded-xl px-2":"group rounded-2xl border bg-white p-4"} onToggle={e=>{if(e.currentTarget.open&&!data&&canMeals)run('list');else if(!e.currentTarget.open)show(null)}}>
    <summary className={inMenu?"flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden":"cursor-pointer font-semibold"}>Meals &amp; portal access {inMenu&&<ChevronDown size={16} className="shrink-0 text-slate2 group-open:rotate-180" aria-hidden="true"/>}</summary>
    {canResidentAccess&&<ResidentPortalAdmin/>}
    {canManageWelcome&&<WelcomeAdmin/>}
    {canMeals&&<><p role="status" className="my-2 text-sm">{busy?'Loading…':notice}</p>
    {data && <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
      <p>Both properties · {rows.filter(r=>r.food).length} with meals · {rows.filter(r=>r.food===null).length} to review</p>
      <details>
        <summary className="cursor-pointer py-2 font-semibold text-[#065e36]">Manage meal plans</summary>
        <input type="search" aria-label="Find resident" placeholder="Name, property or room" className="w-full rounded-xl border p-3" value={search} onChange={e=>find(e.target.value)}/>
        <button className="my-2 text-[#065e36]" onClick={()=>edit({...pending,...Object.fromEntries(visible.filter(r=>r.food===null&&pending[r.id]===undefined).map(r=>[r.id,true]))})}>Include all matching unreviewed residents</button>
        <div className="mb-3 max-h-72 overflow-y-auto">
          {visible.map(r=><label className="flex items-center justify-between gap-2 border-t py-2" key={r.id}><span>{r.name}<small className="block">{r.building} · {r.room}</small></span>
            <select className="rounded-lg border p-2" value={String(pending[r.id]??r.food)} onChange={e=>edit({...pending,[r.id]:e.target.value==='true'})}>
              <option disabled value="null">Review</option><option value="true">With food</option><option value="false">No food</option>
            </select></label>)}
        </div>
      </details>
      {dirty?<div className="flex gap-4"><button className={btn} onClick={()=>run('plans')}>Save {Object.keys(pending).length} changes</button><button onClick={()=>edit({})}>Discard</button></div>:<>
        <label className="block font-semibold">Private portal link
          <select className="mt-2 block w-full rounded-xl border p-3" value={target} onChange={e=>{show(null);say('');choose(e.target.value)}}>
            <option value="kitchen">Shared kitchen · Staff only</option>
            {rows.filter(r=>r.food).map(r=><option key={r.id} value={r.id}>{r.name} · {r.building} · {r.room}</option>)}
          </select>
        </label>
        <p>Anyone with the link can use this portal for 30 days. Share privately. Creating a new link replaces the previous one.</p>
        {expires&&<p>Expires {new Date(expires).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>}
        <div className="flex gap-4"><button className={btn} onClick={()=>run('issue')}>{expires?'Replace link':'Create link'}</button>
          {expires&&<button onClick={()=>run('revoke')}>Revoke</button>}
        </div>
        {invite&&<div className="space-y-2"><input aria-label="Private portal link" readOnly className="w-full rounded-lg border p-2" onFocus={e=>e.target.select()} value={invite}/>
          <button className={btn} onClick={async()=>{try{await navigator.clipboard.writeText(invite);say('Copied. Send only to the intended recipient.')}catch{say('Select the link and copy it manually.')}}}>Copy private link</button>
          {selected && <button type="button" className="block py-2 font-semibold text-[#065e36]" onClick={async()=>{
            const message=`Hi ${selected.name}, welcome to ${selected.building}! Use this private link to manage your meals for the next 30 days. No password is needed. Please keep the link private. For help with your stay or rent, reply here.\n${invite}`
            try{await navigator.clipboard.writeText(message);say('Welcome copied. Paste only in the resident’s private chat.')}catch{say('Copy the private link above manually.')}
          }}>Copy welcome with private link</button>}</div>}
      </>}
    </fieldset>}
    {!busy&&!data&&<button onClick={()=>run('list')}>Retry</button>}</>}
  </details>
}
