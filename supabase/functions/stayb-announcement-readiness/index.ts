import { createClient } from 'jsr:@supabase/supabase-js@2'
import { templateDefinitions } from './templates.ts'
import { utilityTemplateDefinitions,utilityTemplateComponents,utilityTemplateMatches,utilityTemplateCatalog } from './utility-templates.ts'
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const expectedSender='1539168735945069'
const historicAccount='1395163468817624'
const knownBusiness='557702744097044'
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
  if(member.role!=='owner'){
    const anon=Deno.env.get('SUPABASE_ANON_KEY')
    if(!anon)return json({error:'Permission verification unavailable'},503)
    const memberDb=createClient(url,anon,{global:{headers:{Authorization:'Bearer '+auth}},auth:{persistSession:false,autoRefreshToken:false}})
    const {data:allowed,error:permissionError}=await memberDb.rpc('finance_allowed',{company:org,capability:'communications'})
    if(permissionError||allowed!==true)return json({error:'Announcement access required'},403)
  }
  const request=await req.json().catch(()=>({}))
  const submit=request?.action==='submit_templates'
  const submitUtility=request?.action==='submit_utility_templates'
  if(request?.action!==undefined&&!submit&&!submitUtility)return json({error:'Invalid action'},400)
  if((submit||submitUtility)&&(member.role!=='owner'||request.confirmed!==true))return json({error:'Owner confirmation required'},403)
  const token=Deno.env.get('WHATSAPP_ACCESS_TOKEN')
  if(!token)return json({state:'missing_token'})
  let stage='account verification',code:number|undefined
  try{
    const call=async(path:string,init:RequestInit={})=>{
      code=undefined
      const headers=new Headers(init.headers)
      if(!headers.has('Authorization'))headers.set('Authorization','Bearer '+token)
      const response=await fetch('https://graph.facebook.com/v25.0/'+path,{...init,headers,signal:AbortSignal.timeout(12000)})
      const payload=await response.json().catch(()=>null)
      if(!response.ok||payload?.error){
        const value=payload?.error?.code
        code=Number.isInteger(value)?value:undefined
        throw Error('Meta request failed')
      }
      if(!payload)throw Error('Invalid Meta response')
      return payload
    }
    // Never use a WABA for templates until its phone list proves it owns our live bot sender.
    const configured=Deno.env.get('STAYB_WHATSAPP_BUSINESS_ACCOUNT_ID')
    const candidate=configured||historicAccount
    if(!/^\d{10,25}$/.test(candidate))return json({state:'account_unverified'})
    const ownsSender=async(id:string)=>{
      const numbers=await call(id+'/phone_numbers?fields=id,display_phone_number&limit=100')
      return Array.isArray(numbers.data)&&numbers.data.some((n:{id:string;display_phone_number?:string})=>n.id===expectedSender&&String(n.display_phone_number).replace(/\D/g,'')==='918137010627')
    }
    let account=''
    let denied=false
    try{if(await ownsSender(candidate))account=candidate}catch{denied=true;if(code===190)throw Error('Token invalid')}
    // If the historic account is stale, look only in the known StayB business.
    // No account is selected solely by its display name or numeric ID.
    if(!account&&!configured){
      const firstCode=code
      stage='StayB business account lookup'
      try{
        const owned=await call(knownBusiness+'/owned_whatsapp_business_accounts?fields=id&limit=20')
        for(const row of (Array.isArray(owned.data)?owned.data:[]).slice(0,8)){
          if(typeof row.id!=='string'||!/^\d{10,25}$/.test(row.id)||row.id===candidate)continue
          try{if(await ownsSender(row.id)){account=row.id;break}}catch{denied=true;if(code===190)throw Error('Token invalid')}
        }
      }catch{if(code===190)throw Error('Token invalid');denied=true;code=firstCode||code}
    }
    if(!account){
      if(denied)throw Error('Account access not verified')
      return json({state:'account_unverified',stage})
    }
    if(submitUtility){
      // Fixed transactional definitions only; no customer data, image uploads,
      // app subscription lookup or message-send API. Same sender-verified WABA.
      const results=[]
      for(const def of utilityTemplateDefinitions){
        let createAttempted=false
        try{
          stage='find existing utility template'
          const current=await call(account+'/message_templates?name='+encodeURIComponent(def.name)+'&fields=id,name,status,category,language,components&limit=50')
          if(!Array.isArray(current.data))throw Error('Template list unavailable')
          const found=current.data.filter((x:any)=>x.name===def.name&&x.language===def.language)
          if(found.length){
            const existing=found[0]
            results.push({name:def.name,category:existing.category,status:found.length===1&&utilityTemplateMatches(def,existing)?existing.status:'REVIEW_EXISTING',existing:true})
            continue
          }
          if(current.paging?.next)throw Error('Cannot verify duplicate absence')
          stage='submit utility template to Meta'
          createAttempted=true
          const created=await call(account+'/message_templates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            name:def.name,category:def.category,language:def.language,allow_category_change:false,
            components:utilityTemplateComponents(def)
          })})
          if(!created.id)throw Error('Meta did not confirm template')
          results.push({name:def.name,category:created.category||def.category,status:created.category&&created.category!==def.category?'REVIEW_EXISTING':created.status||'SUBMITTED'})
        }catch{
          // If a POST response was lost, require a fresh check before another
          // attempt; the exact name lookup is repeat-safe.
          results.push({name:def.name,category:def.category,status:createAttempted&&code===undefined?'REQUEST_UNKNOWN':'REQUEST_FAILED',stage,...(code===undefined?{}:{code})})
        }
      }
      return json({state:'utility_template_results',templates:results})
    }
    if(submit){
      // Resolve the app using subscriptions of the verified StayB WABA.
      // Never use another WABA, an arbitrary app or user-supplied content.
      stage='bot app verification'
      const apps=await call(account+'/subscribed_apps')
      const subscribed=(Array.isArray(apps.data)?apps.data:[]).map((x:any)=>x.whatsapp_business_api_data||x).filter((x:any)=>typeof x.id==='string'&&/^\d{10,25}$/.test(x.id))
      const configuredApp=Deno.env.get('WHATSAPP_APP_ID')
      const named=subscribed.filter((x:any)=>String(x.name||'').toLowerCase()==='stayb bot')
      const selected=configuredApp?subscribed.filter((x:any)=>x.id===configuredApp):named.length===1?named:subscribed.length===1?subscribed:[]
      if(selected.length!==1)return json({state:'app_unverified',stage})
      const app=selected[0].id
      const results=[]
      for(const def of templateDefinitions){
        try{
          stage='find existing template'
          const current=await call(account+'/message_templates?name='+encodeURIComponent(def.name)+'&fields=id,name,status,category,language,components&limit=50')
          if(!Array.isArray(current.data))throw Error('Template list unavailable')
          const found=current.data.find((x:any)=>x.name===def.name&&x.language===def.language)
          if(found){
            const header=found.components?.find((c:any)=>c.type==='HEADER')
            const body=found.components?.find((c:any)=>c.type==='BODY')
            const matches=header?.format==='IMAGE'&&body?.text===def.body&&found.category===def.category
            results.push({name:def.name,category:found.category,status:matches?found.status:'REVIEW_EXISTING',existing:true})
            continue
          }
          if(current.paging?.next)throw Error('Cannot verify duplicate absence')
          const bytes=Uint8Array.from(atob(def.sample),c=>c.charCodeAt(0))
          stage='upload sample'
          const session=await call(app+'/uploads?file_name='+encodeURIComponent(def.name+'.jpg')+'&file_length='+bytes.length+'&file_type=image%2Fjpeg',{method:'POST'})
          if(typeof session.id!=='string'||!session.id.startsWith('upload:')||session.id.includes('..')||!/^upload:[A-Za-z0-9_+\-=:./?&%]+$/.test(session.id))throw Error('Invalid upload session')
          const uploaded=await call(session.id,{method:'POST',headers:{Authorization:'OAuth '+token,'file_offset':'0','Content-Type':'application/octet-stream'},body:bytes})
          if(typeof uploaded.h!=='string'||!uploaded.h)throw Error('Missing sample handle')
          stage='submit to Meta'
          const created=await call(account+'/message_templates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            name:def.name,category:def.category,language:def.language,components:[
              {type:'HEADER',format:'IMAGE',example:{header_handle:[uploaded.h]}},
              {type:'BODY',text:def.body}
            ]
          })})
          if(!created.id)throw Error('Meta did not confirm template')
          results.push({name:def.name,category:created.category||def.category,status:created.status||'SUBMITTED'})
        }catch{
          results.push({name:def.name,category:def.category,status:'REQUEST_FAILED',stage,...(code===undefined?{}:{code})})
        }
      }
      // This action registers templates only. No messages API is called.
      return json({state:'template_results',templates:results})
    }
    stage='template listing'
    let cursor='',setup:any[]=[],utilityFound:any[]=[],approved:{name:string;category:string;language:string;format:string}[]=[],total=0,complete=false
    for(let page=0;page<5;page++){
      const templates=await call(account+'/message_templates?fields=name,status,category,language,components&limit=100'+(cursor?'&after='+encodeURIComponent(cursor):''))
      if(!Array.isArray(templates.data))throw Error('Templates unavailable')
      total+=templates.data.length
      for(const t of templates.data){
        const def=templateDefinitions.find(d=>d.name===t.name&&d.language===t.language)
        if(def){
          const match=t.category===def.category&&t.components?.find((c:any)=>c.type==='HEADER')?.format==='IMAGE'&&t.components?.find((c:any)=>c.type==='BODY')?.text===def.body
          setup.push({name:t.name,category:t.category,status:match?t.status:'REVIEW_EXISTING'})
        }
        const utility=utilityTemplateDefinitions.find(d=>d.name===t.name&&d.language===t.language)
        if(utility)utilityFound.push({name:t.name,category:t.category,status:utilityTemplateMatches(utility,t)?t.status:'REVIEW_EXISTING'})
        if(t.status!=='APPROVED'||!['UTILITY','MARKETING'].includes(t.category)||typeof t.name!=='string'||typeof t.language!=='string')continue
        const header=Array.isArray(t.components)?t.components.find((c:{type:string})=>c.type==='HEADER'):null
        approved.push({name:t.name,category:t.category,language:t.language,format:header?.format==='IMAGE'?'IMAGE':'TEXT_OR_OTHER'})
      }
      if(!templates.paging?.next){complete=true;break}
      cursor=templates.paging?.cursors?.after||''
      if(!cursor)break
    }
    const utilitySetup=utilityTemplateDefinitions.map(def=>{
      const found=utilityFound.filter(t=>t.name===def.name)
      return found.length===1?found[0]:{name:def.name,category:def.category,status:found.length?'REVIEW_EXISTING':complete?'MISSING':'UNKNOWN'}
    })
    return json({state:'verified',approved:approved.slice(0,100),total,complete,setup,utilitySetup,utilityCatalog:utilityTemplateCatalog,canSubmit:member.role==='owner'})
  }catch{
    const state=code===190?'meta_token_invalid':code===10||code===200?'meta_permission_denied':stage==='template listing'?'template_access_unavailable':'meta_account_access_failed'
    return json({state,stage,...(code===undefined?{}:{code})})
  }
})
