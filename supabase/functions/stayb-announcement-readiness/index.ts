import { createClient } from 'jsr:@supabase/supabase-js@2'
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const expectedSender='1539168735945069'
const historicAccount='1395163468817624'
const origin='https://nivaops.vercel.app'
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}})
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors})
  if(req.method!=='POST')return json({error:'Method not allowed'},405)
  const auth=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!auth)return json({error:'Sign in required'},401)
  const url=Deno.env.get('SUPABASE_URL'),service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if(!url||!service)return json({error:'Unavailable'},503)
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data,error}=await db.auth.getUser(auth)
  if(error||!data.user)return json({error:'Sign in required'},401)
  const {data:member,error:membershipError}=await db.from('memberships').select('role').eq('user_id',data.user.id).eq('organization_id',org).in('role',['owner','manager']).limit(1).maybeSingle()
  if(membershipError||!member)return json({error:'Manager access required'},403)
  const token=Deno.env.get('WHATSAPP_ACCESS_TOKEN')
  if(!token)return json({state:'missing_token'})
  try{
    const call=async(path:string)=>{
      const response=await fetch('https://graph.facebook.com/v25.0/'+path,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(7000)})
      if(!response.ok)throw Error('Meta denied read access')
      return response.json()
    }
    // Never use a WABA for templates until its phone list proves it owns our live bot sender.
    const account=Deno.env.get('STAYB_WHATSAPP_BUSINESS_ACCOUNT_ID')||historicAccount
    if(!/^\d{10,25}$/.test(account))return json({state:'account_unverified'})
    const numbers=await call(account+'/phone_numbers?fields=id,display_phone_number&limit=100')
    if(!Array.isArray(numbers.data)||!numbers.data.some((n:{id:string;display_phone_number?:string})=>n.id===expectedSender&&String(n.display_phone_number).replace(/\D/g,'')==='918137010627'))
      return json({state:'account_unverified'})
    let cursor='',approved:{name:string;category:string;language:string;format:string}[]=[],total=0,complete=false
    for(let page=0;page<5;page++){
      const templates=await call(account+'/message_templates?fields=name,status,category,language,components&limit=100'+(cursor?'&after='+encodeURIComponent(cursor):''))
      if(!Array.isArray(templates.data))throw Error('Templates unavailable')
      total+=templates.data.length
      for(const t of templates.data){
        if(t.status!=='APPROVED'||!['UTILITY','MARKETING'].includes(t.category)||typeof t.name!=='string'||typeof t.language!=='string')continue
        const header=Array.isArray(t.components)?t.components.find((c:{type:string})=>c.type==='HEADER'):null
        approved.push({name:t.name,category:t.category,language:t.language,format:header?.format==='IMAGE'?'IMAGE':'TEXT_OR_OTHER'})
      }
      if(!templates.paging?.next){complete=true;break}
      cursor=templates.paging?.cursors?.after||''
      if(!cursor)break
    }
    return json({state:'verified',approved:approved.slice(0,100),total,complete})
  }catch{return json({state:'template_access_unavailable'})}
})
