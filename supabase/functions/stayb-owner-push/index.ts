import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';
import {normalizeSubscription,makePayload,testPayload} from './push.js';

const allowedOrigin='https://nivaops.vercel.app';
const organization='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
const cors={'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(body:object,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
async function rpc(op:string,payload:object={}){
 const {data,error}=await sb.rpc('stayb_owner_push_internal',{op,payload});
 if(error)throw Error('Notification action failed');
 return data;
}
async function keys(){
 let result=await rpc('config');
 if(!result.keys)result=await rpc('init',webpush.generateVAPIDKeys());
 if(!result.keys)throw Error('Notification configuration unavailable');
 return result.keys;
}
async function deliver(job:{id:string;subscription:unknown},payload:object,vapid:{publicKey:string;privateKey:string}){
 let status='failed';
 try{
  const subscription=normalizeSubscription(job.subscription);
  const details=webpush.generateRequestDetails(subscription,JSON.stringify(payload),{
    vapidDetails:{subject:allowedOrigin,publicKey:vapid.publicKey,privateKey:vapid.privateKey},
    TTL:300,urgency:'normal',contentEncoding:'aes128gcm'
  });
  const headers=new Headers(details.headers);headers.delete('content-length');
  const res=await fetch(details.endpoint,{method:'POST',headers,body:new Uint8Array(details.body),redirect:'error',signal:AbortSignal.timeout(12000)});
  status=res.ok?'accepted':String(res.status);
 }catch{status='failed';}
 try{await rpc('delivery',{id:job.id,status})}catch{/* Do not retry an uncertain send. */}
 return status;
}
Deno.serve(async req=>{
 const origin=req.headers.get('origin');
 if(origin&&origin!==allowedOrigin)return reply({error:'Forbidden origin'},403);
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  const token=req.headers.get('x-stayb-push-cron');
  if(token){
   if(!/^[a-f0-9]{64}$/.test(token))return reply({error:'Forbidden'},403);
   const auth=await rpc('cron_auth',{token});
   if(!auth.ok)return reply({error:'Forbidden'},403);
   const jobs=await rpc('scan');
   if(!jobs.length)return reply({checked:true,attempted:0});
   const vapid=await keys();
   for(const job of jobs)await deliver(job,makePayload(job.changes),vapid);
   return reply({checked:true,attempted:jobs.length});
  }
  const jwt=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'');
  if(!jwt)return reply({error:'Sign in required'},401);
  const {data,error}=await sb.auth.getUser(jwt);
  if(error||!data.user)return reply({error:'Sign in required'},401);
  const actor=data.user.id;
  const {data:membership,error:memberError}=await sb.from('memberships').select('role').eq('user_id',actor).eq('organization_id',organization).eq('role','owner').maybeSingle();
  if(memberError||!membership)return reply({error:'Owner access required'},403);
  const raw=await req.text();if(raw.length>8192)return reply({error:'Request too large'},413);
  const body=JSON.parse(raw||'{}');
  if(body.action==='key'){
   const vapid=await keys();return reply({publicKey:vapid.publicKey});
  }
  if(body.action==='register'){
   let sub;try{sub=normalizeSubscription(body.subscription)}catch{return reply({error:'Unsupported push subscription'},400)}
   return reply(await rpc('register',{user_id:actor,subscription:sub}));
  }
  const endpoint=typeof body.endpoint==='string'?body.endpoint:'';
  if(!endpoint||endpoint.length>2048)return reply({error:'Device subscription required'},400);
  if(body.action==='status'||body.action==='remove')return reply(await rpc(body.action,{user_id:actor,endpoint}));
  if(body.action==='test'){
   if(body.confirmed!==true)return reply({error:'Confirm test first'},400);
   const job=await rpc('test',{user_id:actor,endpoint});
   const status=await deliver(job,testPayload,await keys());
   return reply({status});
  }
  return reply({error:'Invalid action'},400);
 }catch{return reply({error:'Could not complete notification action'},500);}
});
