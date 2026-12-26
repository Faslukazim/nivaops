const origin='https://nivaops.vercel.app'
const sender='1539168735945069', account='2138978976760031'
const template='stayb_resident_service_image', language='en_US'
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const table='stayb_owner_message_test'
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json'}
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers})
const metaCode=p=>Number.isSafeInteger(p?.error?.code)?p.error.code:null

export async function handle(req,db,recipient,token){
  if(req.headers.get('origin')!==origin)return reply({},403)
  if(req.method==='OPTIONS')return new Response(null,{headers,status:204})
  if(req.method!=='POST')return reply({},405)
  const jwt=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!jwt)return reply({},401)
  let claimed=false
  try{
    const user=await db.auth.getUser(jwt)
    if(user.error||!user.data?.user)return reply({},401)
    const owner=await db.from('memberships').select('role').eq('organization_id',org)
      .eq('user_id',user.data.user.id).eq('role','owner').maybeSingle()
    if(owner.error||owner.data?.role!=='owner')return reply({},403)
    const body=await req.json().catch(()=>null)
    const status=body?.action==='status'&&Object.keys(body).length===1
    const retry=body?.action==='retry'&&body.confirmed===true&&[1,2].includes(body.attempt)&&Object.keys(body).length===3
    if(!status&&!retry&&!(body?.action==='send_once'&&body.confirmed===true&&Object.keys(body).length===2))return reply({},400)
    const previous=await db.from(table).select('attempt,attempted_at,state,wamid,meta_code,delivery,event_at,failure_code').order('attempt',{ascending:false})
    if(previous.error)return reply({state:'unavailable'})
    const history=previous.data
    const last=history[0]
    const failed=t=>t.state==='rejected'||t.delivery==='failed'
    const retryAt=last&&last.attempt<3&&history.every(failed)
      ? Math.max(Date.parse(last.attempted_at),Date.parse(last.event_at||last.attempted_at))+300000 : null
    const snapshot=last?{...last,state:last.delivery||last.state,meta_code:last.failure_code??last.meta_code,history,retryAt}:{state:'ready'}
    if(status||(!retry&&last))return reply(snapshot)
    if(retry&&(!retryAt||retryAt>Date.now()||body.attempt!==last.attempt))return reply({...snapshot,blocked:true})
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(recipient))
    if(!token||typeof recipient!=='string'||Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!=='7a323a5885f9ced020c563a9bf188c71cb7c0238c4f1f9a733fef4597b35caa2')return reply({state:'unavailable'})
    const graph=async(path,payload)=>{
      const res=await fetch('https://graph.facebook.com/v25.0/'+path,{
        method:payload?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:payload?JSON.stringify(payload):undefined})
      const value=await res.json()
      return {ok:res.ok&&!value?.error,value,status:res.status}
    }
    const phones=await graph(account+'/phone_numbers?fields=id,display_phone_number&limit=100')
    if(!phones.ok||!phones.value.data?.some(n=>n.id===sender&&String(n.display_phone_number).replace(/\D/g,'')==='918137010627'))
      return reply({state:'sender',meta_code:metaCode(phones.value)})
    const list=await graph(account+'/message_templates?name='+template+'&fields=name,language,status,category,components&limit=100')
    const valid=list.ok&&list.value.data?.some(t=>t.name===template&&t.language===language&&t.status==='APPROVED'&&t.category==='UTILITY'
      &&t.components?.some(c=>c.type==='HEADER'&&c.format==='IMAGE')
      &&t.components.some(c=>c.type==='BODY'&&c.text==='StayB resident service notice. Please see the attached update regarding your stay.'))
    if(!valid)return reply({state:'template',meta_code:metaCode(list.value)})
    // The primary key arbitrates concurrent clients. Never retry a POST after an ambiguous result.
    const attempt=retry?body.attempt+1:1
    const lock=retry?await db.rpc('stayb_test_retry',{p_attempt:body.attempt,p_owner:user.data.user.id}):await db.from(table).insert({singleton:true})
    if(retry&&lock.data!==attempt)return reply({state:'blocked'})
    if(lock.error)return reply({state:lock.error.code==='23505'?'pending':'unavailable'})
    claimed=true
    let result={state:'unknown',wamid:null,meta_code:null}
    try{
      const res=await graph(sender+'/messages',{messaging_product:'whatsapp',to:recipient,type:'template',
        template:{name:template,language:{code:language},components:[{type:'header',parameters:[
          {type:'image',image:{link:origin+'/stayb-owner-check-v1.jpg'}}
        ]}]}})
      const m=res.value?.messages?.[0]
      if(res.ok&&typeof m?.id==='string'&&/^wamid\.[A-Za-z0-9_+/=-]{1,500}$/.test(m.id)){
        result={state:m.message_status==='held_for_quality_assessment'?'held':'accepted',wamid:m.id,meta_code:null}
      }else if(!res.ok){
        result={...result,state:res.status>=400&&res.status<500&&res.value?.error?'rejected':'unknown',meta_code:metaCode(res.value)}
      }
    }catch{ /* retain the lock */ }
    try{
      const saved=await db.from(table).update(result).eq('attempt',attempt).eq('state','pending').select('state').single()
      if(saved.error||!saved.data)return reply({...result,unsaved:true})
    }catch{return reply({...result,unsaved:true})}
    return reply({...result,attempt})
  }catch{return reply({state:claimed?'unknown':'unavailable'})}
}
