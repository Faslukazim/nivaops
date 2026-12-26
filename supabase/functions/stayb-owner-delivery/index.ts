import {createRemoteJWKSet,jwtVerify} from 'npm:jose@6.3.1'
import {createClient} from 'jsr:@supabase/supabase-js@2'

const team='faslukazims-projects'
const issuer='https://oidc.vercel.com/'+team
const keys=createRemoteJWKSet(new URL(issuer+'/.well-known/jwks'))
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth:{persistSession:false,autoRefreshToken:false}})
const done=(status:number)=>new Response(null,{status})

Deno.serve(async req=>{
  if(req.method!=='POST')return done(405)
  try{
    const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]||''
    const {payload}=await jwtVerify(token,keys,{issuer,audience:'https://vercel.com/'+team,
      subject:'owner:'+team+':project:stayb-bot-live-webhook:environment:production',requiredClaims:['exp','iat']})
    if(payload.project_id!=='prj_TxX5dZbViLAvDXOMHzvJBIbF1Jeh'||payload.owner_id!=='team_Oq36I4Wk0copOzhjfAoEt7XC')return done(403)
  }catch{return done(403)}
  const body=await req.json().catch(()=>null)
  if(!Array.isArray(body?.events)||!body.events.length||body.events.length>100)return done(400)
  let ok=true
  for(const event of body.events){
    if(typeof event?.id!=='string'||!/^wamid\.[A-Za-z0-9_+/=-]{1,500}$/.test(event.id)
      ||!['sent','failed','delivered','read'].includes(event.status)||!Number.isSafeInteger(event.time)
      ||!(event.code===null||Number.isSafeInteger(event.code)))return done(400)
    const receipt=await db.rpc('stayb_dispatch',{op:'event',p:{id:event.id,status:event.status,time:event.time,code:event.code}})
    if(receipt.error||receipt.data!==true)ok=false
    if(event.owner===false)continue
    const {data,error}=await db.rpc('stayb_test_event',{p_id:event.id,p_status:event.status,p_time:event.time,p_code:event.code})
    if(error||data!==true)ok=false
  }
  return done(ok?204:503)
})
