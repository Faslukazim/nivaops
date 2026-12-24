import {useEffect,useState} from 'react'
import {supabase} from './lib/supabase'

const labels={
  pending:'One attempt is locked. Check status before taking any further action.',
  accepted:'Meta accepted the test. Delivery is unconfirmed.',
  held:'Meta is holding the test for quality review. Delivery is unconfirmed.',
  unknown:'Meta’s response was unclear. The test is locked to prevent a duplicate.',
  rejected:'Meta rejected the test. The attempt is locked for review.',
  sender:'Could not verify the StayB sender. No message sent.',
  template:'Could not verify the approved Utility image template. No message sent.',
  unavailable:'Could not verify test readiness. Check your owner session and refresh.'
}
const reasons={131042:'Check WhatsApp billing and available funds.',190:'Meta access needs renewal.',132001:'Check the approved template and language.',131026:'Meta could not deliver the message.',131005:'Check Meta permissions.'}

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
  async function act(){
    if(busy||!result)return
    if(ready&&!window.confirm('Send one WhatsApp Utility test to Abid (ending 4074)? Meta charges may apply. No draft or resident will be used.'))return
    setBusy(true)
    setResult(await invoke(ready?{action:'send_once',confirmed:true}:{action:'status'}))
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
    {!result?.wamid&&<button type="button" className="min-h-11 rounded-xl bg-green px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={act} disabled={!result||busy}>{busy?'Please wait…':ready?'Send test to me':'Check test status'}</button>}
  </section>
}
