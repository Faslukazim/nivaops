import {useState} from 'react'
import {supabase} from './lib/supabase'

const labels={
 billing:'Meta reported a billing failure. Check WhatsApp billing. Sending is paused for one hour after the last billing error.',
 limit:'This batch would exceed 150 attempts in 24 hours. Try again later.',
 unavailable:'Could not confirm the result. Refresh delivery before continuing.',
 denied:'Only a StayB owner can send.',
 changed:'The draft, audience or permissions changed. Reopen the saved draft and review again.',
 poster:'Poster mismatch. Reopen the saved draft and check the image.',
 empty:'No new eligible recipients. Check opt-ins and previous attempts. Identical posters are blocked for 24 hours.',
 sender:'Could not verify the StayB sender.',
 template:'Could not verify the exact approved image template. Check bot access.',
 invalid:'Review expired or invalid recipient. Check the audience and review again.',
 media:'Poster upload to WhatsApp failed. No messages submitted.',
 stopped:'Batch stopped. Check delivery, consent and the 150-attempt daily limit before continuing.',
 submitted:'Batch submitted. Refresh delivery to check Meta receipts.'
}
export default function AnnouncementDispatch({saved,poster,preview,canReview}){
 const [plan,setPlan]=useState(null),[busy,setBusy]=useState(false)
 const [summary,setSummary]=useState([]),[message,setMessage]=useState(''),[confirm,setConfirm]=useState('')
 async function invoke(body){
  const {data,error}=await supabase.functions.invoke('stayb-announcement-send',{body:{draft:saved.id,...body}})
  if(error||!data?.state)throw Error()
  return data
 }
 async function run(action){
  if(busy)return
  if(action==='send'){
   if(!plan||!canReview||confirm!=='SEND '+plan.recipients.length)return
   if(!window.confirm('Send this '+plan.category+' poster to the '+plan.recipients.length+' people listed? Meta charges may apply. This cannot be undone.'))return
  }
  setBusy(true);setPlan(null);setConfirm('');setMessage('')
  try{
   if(action!=='status'){
    const bytes=await crypto.subtle.digest('SHA-256',await poster.arrayBuffer())
    const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
    const res=await invoke({action,poster:digest,version:saved.updated_at,...(action==='send'?{confirmed:true,review:plan.review,expires:plan.expires}:{})})
    if(res.state==='review')setPlan(res)
    else setMessage([labels[res.state]||labels.unavailable,res.count!=null?'Accepted in this batch '+res.count+'.':'',res.code?'Meta '+res.code:''].join(' '))
   }
   const result=await invoke({action:'status'})
   if(result.state!=='status')throw Error()
   setSummary(result.summary)
   if(action==='status'&&!result.summary.length)setMessage('No attempts recorded.')
  }catch{setMessage(labels.unavailable);setPlan(null)}
  finally{setBusy(false)}
 }
 return <div className="space-y-3 rounded-2xl border border-border bg-mist p-4 text-sm">
  <strong>WhatsApp · Owner only</strong>
  <p>From +91 81370 10627 · Up to 10 at a time. Each batch needs approval. Once started, keep this draft unchanged. No automatic retries.</p>
  {!canReview&&<p>Save the draft with a poster before review.</p>}
  <div className="flex flex-wrap gap-3">
   <button type="button" disabled={busy||!canReview} className="min-h-11 font-semibold text-tint disabled:opacity-50" onClick={()=>run('review')}>Review next batch</button>
   <button type="button" disabled={busy} className="min-h-11 font-semibold" onClick={()=>run('status')}>Refresh delivery</button>
  </div>
  <div role="status">{busy?'Checking…':message}
   {summary.map(s=><p key={s.state+String(s.code)}>{s.count} · {s.state} {s.code?' · Meta '+s.code:''}{s.code===131042?' · Check WhatsApp billing':''}</p>)}
  </div>
  {plan&&canReview&&<div className="space-y-3 rounded-xl bg-white p-3">
   <strong>{plan.title} · {plan.category}</strong>
   <img className="max-h-80 w-full object-contain" src={preview} alt="Poster that will be sent"/>
   <p>{plan.caption}</p>
   <p className="text-xs text-slate2">Only this poster and approved caption will be sent. Draft text and title are excluded.</p>
   <strong>Next {plan.recipients.length} of {plan.total} remaining</strong>
   <ul className="divide-y divide-border">{plan.recipients.map((r,i)=><li className="py-1" key={i}>{r.name} · {r.building} {r.room} · •••• {r.last}</li>)}</ul>
   <p>{plan.category==='UTILITY'?'Service updates only. Use Greetings for promotions.':'Marketing opt-ins only.'} Meta charges may apply. Review expires in five minutes.</p>
   <label className="block">Type SEND {plan.recipients.length} to confirm
    <input className="mt-1 block w-full rounded-xl border border-border p-3" autoComplete="off" value={confirm} onChange={e=>setConfirm(e.target.value)}/>
   </label>
   <button type="button" disabled={busy||confirm!=='SEND '+plan.recipients.length} className="min-h-11 rounded-xl bg-green px-4 font-semibold text-white disabled:opacity-50" onClick={()=>run('send')}>Send to {plan.recipients.length} via WhatsApp</button>
  </div>}
 </div>
}
