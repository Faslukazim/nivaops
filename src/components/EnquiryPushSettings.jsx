import {useEffect,useState} from 'react';
import {Bell} from 'lucide-react';
import {supabase} from '../lib/supabase';

const supported=()=>typeof window!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
const keyBytes=key=>Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4)),c=>c.charCodeAt(0));
async function request(body){
 const {data,error}=await supabase.functions.invoke('stayb-owner-push',{body});
 if(error||data?.error)throw Error('Notification service unavailable.');
 return data;
}
async function worker(){
 if(!navigator.serviceWorker.controller)await navigator.serviceWorker.register('/sw.js');
 return navigator.serviceWorker.ready;
}
export async function disableEnquiryPushOnSignOut(){
 if(!supported())return;
 try{
  const reg=await navigator.serviceWorker.getRegistration('/');
  const current=await reg?.pushManager.getSubscription();
  if(!current)return;
  // Local unsubscribe stops delivery even when the network is unavailable.
  try{await Promise.race([request({action:'remove',endpoint:current.endpoint}),new Promise(resolve=>setTimeout(resolve,1500))]);}catch{}
  await current.unsubscribe();
 }catch{}
}
export default function EnquiryPushSettings(){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[enabled,setEnabled]=useState(false);
 const [sub,setSub]=useState(null),[error,setError]=useState(''),[note,setNote]=useState('');
 useEffect(()=>{
  if(!supported())return;
  let live=true;
  async function load(){
   try{
    const reg=await worker(),cur=await reg.pushManager.getSubscription();
    if(!live)return;
    setSub(cur);
    if(cur){const result=await request({action:'status',endpoint:cur.endpoint});if(live)setEnabled(Boolean(result.enabled)&&Notification.permission==='granted');}
   }catch{if(live)setError('Could not check this device. Try again.');}
  }
  load();return()=>{live=false};
 },[open]);
 async function enable(){
  if(busy||!supported())return;
  setBusy(true);setError('');setNote('');
  try{
   // Start permission prompt in direct response to the tap (required on iOS).
   const permission=await Notification.requestPermission();
   if(permission!=='granted')throw Error('Notifications not allowed. Check iPhone Settings → Notifications.');
   const {publicKey}=await request({action:'key'});
   const reg=await worker();
   let current=await reg.pushManager.getSubscription();
   const wanted=keyBytes(publicKey);
   if(current?.options?.applicationServerKey&&
      (current.options.applicationServerKey.byteLength!==wanted.byteLength || !Array.from(new Uint8Array(current.options.applicationServerKey)).every((b,i)=>b===wanted[i]))){
     await current.unsubscribe();current=null;
   }
   if(!current)current=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:wanted});
   await request({action:'register',subscription:current.toJSON()});
   setSub(current);setEnabled(true);setNote('Enabled for this device.');
  }catch(e){setError(e?.message||'Could not enable notifications.');}
  finally{setBusy(false)}
 }
 async function disable(){
  if(!sub||busy)return;
  setBusy(true);setError('');setNote('');
  try{
   await request({action:'remove',endpoint:sub.endpoint});
   await sub.unsubscribe();setSub(null);setEnabled(false);setNote('Notifications disabled.');
  }catch{setError('Could not disable. Try again or revoke notification permission in Settings.');}
  finally{setBusy(false)}
 }
 async function test(){
  if(!sub||busy)return;
  setBusy(true);setError('');setNote('');
  try{
   const {status}=await request({action:'test',endpoint:sub.endpoint,confirmed:true});
   if(status==='accepted')setNote('Test sent. Check your phone’s Notification Center.');
   else if(status==='404'||status==='410'){setEnabled(false);setError('This device subscription expired. Enable again.');}
   else setError('The push service did not accept this test. Try again shortly.');
  }catch{setError('Test could not be sent. Wait 30 seconds and try again.');}
  finally{setBusy(false);}
 }
 return <section className="rounded-xl border border-border bg-white px-4 py-2">
  <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 text-left text-sm font-semibold text-ink"><Bell size={17} aria-hidden="true"/> Enquiry alerts <span className="ml-auto text-xs font-normal text-slate2">{enabled?'On':'Set up'}</span></button>
  {open&&<div className="space-y-2 pb-2 text-sm text-slate2">
   <p>New enquiries and vacancy matches only. Notifications arrive on this device even when NivaOps is closed.</p>
   {!supported()?<p>On iPhone, add NivaOps to your Home Screen and open it there to enable notifications.</p>:<div className="flex flex-wrap items-center gap-3">
    {!enabled?<button type="button" className="min-h-11 font-semibold text-tint" disabled={busy} onClick={enable}>{busy?'Working…':'Enable notifications'}</button>:<>
      <button type="button" className="min-h-11 font-semibold text-tint" disabled={busy} onClick={test}>Send test</button>
      <button type="button" className="min-h-11 text-slate2" disabled={busy} onClick={disable}>Turn off</button></>}
   </div>}
   {note&&<p role="status" className="text-xs text-tint">{note}</p>}{error&&<p role="alert" className="text-xs text-coral">{error}</p>}
  </div>}
 </section>;
}
