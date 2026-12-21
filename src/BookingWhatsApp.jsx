import { useEffect, useRef, useState } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { supabase } from './lib/supabase'
import { normalizePhone, isValidPhone } from './components/ui'
import { buildDraft, whatsapp, dateLabel } from './utils/staybMessage'

const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#087743] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065e36]'
import { stayBOrg } from './lib/staybDriveId'
export { stayBOrg }

export function ReplyToRequest({request:r,type}){
  const msg=[
    'Hi '+r.full_name+', thanks for contacting StayB!',
    'We received your request for a '+type+' bed, four sharing with food, for '+dateLabel(r.arrival)+'.',
    'When would you like to visit? We’ll check availability and arrange a time with you.',
    'No payment is needed before your visit.'
  ].join('\n\n')
  if(!isValidPhone(r.phone))return null
  return <a className={button} target="_blank" rel="noreferrer" href={whatsapp(normalizePhone(r.phone),msg)}>
    <MessageCircle size={17}/>Reply on WhatsApp
  </a>
}

export function BookingWhatsApp({booking}){
  const [open,set]=useState(false)
  if(booking.organization_id!==stayBOrg || !booking.phone || !booking.move_in_terms)return null
  return <>
    <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-green/30 bg-green/5 px-3 text-xs font-semibold text-[#065e36]" onClick={()=>set(true)}>
      <MessageCircle size={16}/>WhatsApp
    </button>
    {open&&<MessageDialog id={booking.id} close={()=>set(false)}/>}
  </>
}

export function MessageDialog({id,admission=false,moveInCharges,close}){
  const ref=useRef(null)
  const [draft,set]=useState(null)
  const [error,fail]=useState('')
  const [version,retry]=useState(0)
  useEffect(()=>{
    const el=ref.current
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    let active=true
    async function load(){
      set(null);fail('')
      try{
        const {data,error}=await supabase.rpc('stayb_payment_message',{source_id:id,admission})
        if(!active)return
        if(error)throw error
        if(!data)return fail('Check the current balance and move-in date before sending a message.')
        if(!isValidPhone(data.phone))return fail('Add a valid WhatsApp number to continue.')
        set({...data,text:buildDraft(data,moveInCharges)})
      }catch{if(active)fail('Could not load the saved payment details.')}
    }
    load()
    return ()=>{active=false}
  },[id,admission,moveInCharges,version])
  const title=!draft?'WhatsApp reply':draft.due?'Request payment':admission?'Confirm admission':'Confirm booking'
  return <dialog ref={ref} aria-label={title} onCancel={close} className="m-auto max-h-[88dvh] w-[94vw] max-w-md overflow-y-auto rounded-3xl bg-white p-5 text-ink shadow-xl backdrop:bg-black/40">
    <div className="flex items-center justify-between">
      <h2 className="font-display text-xl font-bold">{title}</h2>
      <button type="button" aria-label="Close WhatsApp draft" className="p-2" onClick={close}><X size={20}/></button>
    </div>
    {error?<p role="alert" className="my-4">{error} <button type="button" className="underline" onClick={()=>retry(v=>v+1)}>Refresh</button></p>:!draft?<p role="status">Checking saved payments…</p>:<>
      <p className="mb-3 text-sm text-slate2">To {draft.name} · {normalizePhone(draft.phone)}</p>
      <div className="today-deck whitespace-pre-line break-words rounded-2xl p-4 text-sm leading-relaxed">{draft.text}</div>
      <p className="my-3 text-xs text-slate2">{draft.due>0 ? 'Verify the credit in your account before recording payment.' : 'Review the details before sending.'} WhatsApp opens with this draft.</p>
      <a className={button+' w-full'} target="_blank" rel="noreferrer" href={whatsapp(normalizePhone(draft.phone),draft.text)}> <MessageCircle size={18}/>Open WhatsApp</a>
    </>}
    <button type="button" className="mt-2 min-h-11 w-full text-sm font-semibold" onClick={close}>Done</button>
  </dialog>
}
