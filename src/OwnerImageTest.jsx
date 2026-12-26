import {useEffect,useState} from 'react'
import {supabase} from './lib/supabase'

const labels={
  sent:'Sent by WhatsApp. Delivery is unconfirmed.',
  delivered:'Delivered to Abid.',
  read:'Read by Abid.',
  failed:'Meta reported a delivery failure.',
  blocked:'Retry blocked. Refresh to check the latest attempt.',
  pending:'One attempt is locked. Check status before taking any further action.',
  accepted:'Meta accepted the test. Delivery is unconfirmed.',
  held:'Meta is holding the test for quality review. Delivery is unconfirmed.',
  unknown:'Meta’s response was unclear. The test is locked to prevent a duplicate.',
  rejected:'Meta rejected the test. Check the error before retrying.',
  sender:'Could not verify the StayB sender. No message sent.',
  template:'Could not verify the approved Utility image template. No message sent.',
  unavailable:'Could not verify test readiness. Check your owner session and refresh.'
}
const reasons={131042:'Check WhatsApp billing and available funds.',190:'Meta access needs renewal.',132001:'Check the approved template and language.',131026:'Meta could not deliver the message.',131005:'Check Meta permissions.'}

const stamp=value=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'medium'})+' IST'

async function invoke(body){
  try{
    const {data,error}=await supabase.functions.invoke('stayb-owner-image-test',{body})
    if(!error&&data?.state)return data
  }catch{ /* do not replay a send */ }
  return {state:body.action==='status'?'unavailable':'unknown'}
}
export default function OwnerImageTest(){
  const [result,setResult]=useState(null)
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    let live=true
    invoke({action:'status'}).then(r=>{if(live)setResult(r)})
    return ()=>{live=false}
  },[])
  const ready=result?.state==='ready'
  const retry=result?.retryAt && result.retryAt<=Date.now()
  async function act(send=false){
    if(busy||!result)return
    if(send&&(!ready&&!retry))return
    if(send&&!window.confirm((ready?'Send one Utility test':'Retry once after resolving the failure')+' to Abid (ending 4074)? Meta charges may apply.'))return
    setBusy(true)
    const response=await invoke(!send?{action:'status'}:ready?{action:'send_once',confirmed:true}
      :{action:'retry',attempt:result.attempt,confirmed:true})
    const latest=response.attempt&&!response.history?await invoke({action:'status'}):null
    setResult(latest?.history?latest:response)
    setBusy(false)
  }
  return <section className="space-y-2 rounded-xl bg-mist p-3">
    <h3 className="font-semibold">Owner test · Abid only · •••• 4074</h3>
    <div className="flex flex-wrap items-center gap-3">
      <img className="w-36 rounded-lg" src="/stayb-owner-check-v1.jpg" alt="StayB test only. WhatsApp delivery check for Abid."/>
      <p className="min-w-0 flex-1 basis-40 text-xs text-slate2">StayB resident service notice. Please see the attached update regarding your stay.</p>
    </div>
    <p className="text-xs">One Utility message from +91 81370 10627. Drafts and resident lists are excluded.</p>
    <div role="status" className="break-words text-sm">
      {!result?'Checking test status…':labels[result.state]}
      {result?.meta_code&&<p>Meta code {result.meta_code} {reasons[result.meta_code]}</p>}
      {result?.wamid&&<p className="break-all text-xs">Message ID {result.wamid}</p>}
      {result?.unsaved&&<p>Save this result now. NivaOps could not store the response.</p>}
    </div>
    {result?.history&&<details className="text-xs">
      <summary>Attempt {result.attempt} of 3 · History</summary>
      {result.history.map(t=><p key={t.attempt} className="mt-2 break-all">
        #{t.attempt} · {t.delivery||t.state} · {stamp(t.event_at||t.attempted_at)}
        {(t.failure_code||t.meta_code)&&<> · Meta {t.failure_code||t.meta_code}</>}
        {t.wamid&&<><br/>{t.wamid}</>}
      </p>)}
    </details>}
    {result?.retryAt&&!retry&&<p className="text-xs">Refresh after {stamp(result.retryAt)} to check retry eligibility.</p>}
    {result?.attempt===3&&<p className="text-xs">Attempt limit reached.</p>}
    {(ready||retry)&&<button type="button" className="min-h-11 rounded-xl bg-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={()=>act(true)}>{ready?'Send test to me':'Retry test once'}</button>}
    {!ready&&<button type="button" className="min-h-11 px-3 text-sm font-semibold" disabled={busy||!result} onClick={()=>act()}>{busy?'Checking…':'Refresh status'}</button>}
  </section>
}
