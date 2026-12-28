const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const sender='1539168735945069',waba='2138978976760031'
const templates={
 notice:['stayb_resident_service_image','UTILITY','StayB resident service notice. Please see the attached update regarding your stay.'],
 marketing:['stayb_greeting_image','MARKETING','A message from StayB Hostels.']
}
const origin='https://nivaops.vercel.app'
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'}
const reply=(state,extra={})=>Response.json({state,...extra},{headers})
async function hash(bytes){
 const digest=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
const digits=phone=>phone.startsWith('+')?phone.slice(1):'91'+phone
async function job(db,op,p){
 const {data,error}=await db.rpc('stayb_announcement_job',{op,p})
 if(error)throw Error()
 return data
}
export async function handle(req,db,token){
 // Only a short-lived, single-use scheduler ticket can enter the worker.
 // The caller cannot supply recipients, an owner identity or message content.
 if(req.method==='POST'&&!req.headers.has('origin')){
  try{
   const {ticket}=await req.json()
   if(typeof ticket!=='string'||!/^[a-f0-9-]{36}$/.test(ticket))return new Response(null,{status:403})
   const work=await job(db,'take',{ticket})
   if(!work)return new Response(null,{status:403})
   const result=await (await execute(null,db,token,work)).json()
   const done=await job(db,'finish',{lease:work.lease,...result})
   return new Response(null,{status:done?204:409})
  }catch{return new Response(null,{status:503})}
 }
 return execute(req,db,token,null)
}
async function execute(req,db,token,work){
 if(!work){
 if(req.headers.get('origin')!==origin)return new Response(null,{status:403})
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return new Response(null,{status:405})
 }
 let stage='unavailable',count=0
 try{
  let actor=work?.actor
  if(!work){
  const jwt=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!jwt)return reply('denied')
  const {data,error}=await db.auth.getUser(jwt)
  actor=data?.user?.id
  if(error||!actor)return reply('denied')
  }
  const membership=await db.from('memberships').select('role').eq('organization_id',org).eq('user_id',actor).eq('role','owner').maybeSingle()
  if(membership.error||membership.data?.role!=='owner')return reply('denied')
  const body=work?{...work.payload,action:'send',confirmed:true}:await req.json()
  const {action,draft,poster,version,expires}=body
  if(!/^[a-f0-9-]{36}$/.test(draft)||!(work?['send']:['review','queue','status','stop']).includes(action))return reply('invalid')
  const rpc=async(op,p)=>{
   const res=await db.rpc('stayb_dispatch',{op,p})
   if(res.error)throw Error()
   return res.data
  }
  const base={actor,draft,poster,version}
  if(action==='status'||action==='stop')return reply('status',{job:await job(db,action,{actor,draft,id:body.id}),summary:await rpc('status',{actor,draft})})
  if(action==='queue'&&body.mediaId!=null)return reply('invalid')
  if(action!=='review'&&(body.confirmed!==true||!Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+300000||
    Object.keys(body).some(k=>!['action','draft','poster','version','confirmed','expires','review','mediaId'].includes(k))))return reply('invalid')
  stage='changed'
  const plan=await rpc('review',base)
  if(plan.blocked)return reply(plan.blocked)
  const batch=plan.targets.slice(0,10)
  if(!batch.length)return reply('empty')
  if(new Set(plan.targets.map(r=>digits(r.phone))).size!==plan.targets.length||plan.targets.some(r=>!/^\d{7,15}$/.test(digits(r.phone))||['918137010627','919633310117'].includes(digits(r.phone))))return reply('invalid')
  const [name,category,caption]=templates[plan.category]
  const until=action==='review'?Date.now()+300000:expires
  if(!token)return reply('unavailable')
  const encoder=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',encoder.encode(token),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  // Each successful batch signs only the exact remaining audience. The next
  // request must independently reproduce it from the live consent roster.
  const sign=async(targets,expiry,mediaId)=>hash(await crypto.subtle.sign('HMAC',key,
   encoder.encode(JSON.stringify(['background-v1',base,{...plan,targets},expiry,name,category,caption,mediaId]))))
  const review=await sign(plan.targets,until,action==='send'?body.mediaId??null:null)
  if(action!=='review'&&body.review!==review)return reply('changed')
  const file=await db.storage.from('stayb-announcement-posters').download(draft+'/poster.jpg')
  if(file.error||!file.data||file.data.size>1048576||file.data.type!=='image/jpeg')return reply('poster')
  const bytes=await file.data.arrayBuffer()
  if(new Uint8Array(bytes)[0]!==255||new Uint8Array(bytes)[1]!==216||await hash(bytes)!==poster)return reply('poster')
  stage='template'
  async function graph(path,payload){
   const form=payload instanceof FormData
   const res=await fetch('https://graph.facebook.com/v25.0/'+path,{
    method:payload?'POST':'GET',signal:AbortSignal.timeout(8000),redirect:'error',
    headers:{Authorization:'Bearer '+token,...(form?{}:{'Content-Type':'application/json'})},
    body:form?payload:JSON.stringify(payload)})
   const json=await res.json()
   if(!res.ok||json.error){
    const code=json.error?.code
    if(path===sender+'/messages'&&res.status>=400&&res.status<500&&Number.isInteger(code))return {rejected:code}
    throw Error()
   }
   return json
  }
  const phones=await graph(waba+'/phone_numbers?fields=id,display_phone_number&limit=100')
  if(!phones.data?.some(x=>x.id===sender&&x.display_phone_number.replace(/\D/g,'')==='918137010627'))return reply('sender')
  const list=await graph(waba+'/message_templates?name='+name+'&fields=name,status,language,category,components&limit=100')
  if(!list.data.some(t=>t.name===name&&t.status==='APPROVED'&&t.category===category&&t.language==='en_US'&&
    t.components.some(c=>c.type==='HEADER'&&c.format==='IMAGE')&&t.components.some(c=>c.type==='BODY'&&c.text===caption)))return reply('template')
  if(action==='review')return reply('review',{sequence:2,review,expires:until,category,caption,title:plan.title,total:plan.targets.length,
   recipients:plan.targets.map(r=>({name:r.name,building:r.building,room:r.room,last:r.phone.slice(-4)}))})
  if(action==='queue'){
   if(plan.targets.length>150)return reply('limit')
   const renewed=Date.now()+300000
   const queued=await job(db,'queue',{...base,expires:renewed,approval:review,review:await sign(plan.targets,renewed,null),total:plan.targets.length})
   return queued?reply('queued',{job:queued}):reply('invalid')
  }
  stage='media'
  const form=new FormData()
  form.set('messaging_product','whatsapp')
  form.set('type','image/jpeg')
  form.set('file',file.data,'poster.jpg')
  const media=body.mediaId?{id:body.mediaId}:await graph(sender+'/media',form)
  if(!/^\d+$/.test(media.id))return reply('media')
  stage='stopped'
  for(const item of batch){
   if(Date.now()>=expires)return reply(stage,{count})
   const claim=await rpc('claim',{...base,item})
   if(!claim)return reply(stage,{count})
   let result={claim,state:'unknown'}
   try{
    const response=await graph(sender+'/messages',{messaging_product:'whatsapp',to:digits(item.phone),type:'template',
     template:{name,language:{code:'en_US'},components:[{type:'header',parameters:[{type:'image',image:{id:media.id}}]}]}})
    const wamid=response.messages?.[0]?.id
    if(response.rejected)result={claim,state:'rejected',code:response.rejected}
    else if(typeof wamid==='string'&&/^wamid\.[a-zA-Z0-9_+/=-]{1,500}$/.test(wamid))result={claim,state:'accepted',wamid}
   }catch{ /* A timeout is never permission to replay. */ }
   if(!await rpc('finish',result)||result.state!=='accepted')return reply(stage,{count,code:result.code})
   count++
  }
  const remaining=plan.targets.slice(batch.length)
  if(!remaining.length)return reply('submitted',{count})
  const expiry=Date.now()+300000
  return reply('submitted',{count,next:{mediaId:media.id,expires:expiry,review:await sign(remaining,expiry,media.id)}})
 }catch{return reply(stage,{count})}
}
