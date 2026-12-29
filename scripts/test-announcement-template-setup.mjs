import assert from 'node:assert/strict'
import fs from 'node:fs'
import {build} from 'esbuild'
const source='supabase/functions/stayb-announcement-readiness/index.ts'
const local=source.replace('index.ts','.mock-test.ts')
const out=source.replace('index.ts','.mock-test.mjs')
let handler,role='owner',communicationAccess=false
const calls=[],created=[]
globalThis.Deno={env:{get:key=>['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_ANON_KEY','WHATSAPP_ACCESS_TOKEN'].includes(key)?'dummy-test-only':undefined},serve:fn=>handler=fn}
globalThis.__mockClient=()=>({rpc:async(name,args)=>({data:name==='finance_allowed'&&args.capability==='communications'&&communicationAccess}),auth:{getUser:async()=>({data:{user:{id:'fixture-owner'}}})},from:()=>{const chain={select:()=>chain,eq:()=>chain,in:()=>chain,limit:()=>chain,maybeSingle:async()=>({data:{role}})};return chain}})
const response=x=>new Response(JSON.stringify(x),{status:200,headers:{'Content-Type':'application/json'}})
globalThis.fetch=async(url,init={})=>{
 const u=new URL(url),path=u.pathname.replace('/v25.0/',''),method=init.method||'GET'
 calls.push({path,method})
 assert.ok(!path.endsWith('/messages'),'template setup must never send messages')
 if(path==='1395163468817624/phone_numbers')return response({data:[]})
 if(path==='557702744097044/owned_whatsapp_business_accounts')return response({data:[{id:'123456789012345'}]})
 if(path==='123456789012345/phone_numbers')return response({data:[{id:'1539168735945069',display_phone_number:'+91 81370 10627'}]})
 if(path==='123456789012345/subscribed_apps')return response({data:[{whatsapp_business_api_data:{name:'StayB Bot',id:'234567890123456'}}]})
 if(path==='234567890123456/uploads'){
  assert.equal(method,'POST');assert.equal(u.searchParams.get('file_type'),'image/jpeg')
  assert.ok(Number(u.searchParams.get('file_length'))>1000)
  return response({id:'upload:dummy?sig=fixture'})
 }
 if(path==='upload:dummy'){
  assert.equal(method,'POST');assert.equal(init.headers.get('file_offset'),'0')
  assert.equal(init.body[0],255);assert.equal(init.body[1],216)
  return response({h:'fixture-handle'})
 }
 if(path==='123456789012345/message_templates'){
  if(method==='GET')return response({data:created.filter(x=>!u.searchParams.has('name')||x.name===u.searchParams.get('name'))})
  const t=JSON.parse(init.body);assert.equal(t.components[0].format,'IMAGE');assert.equal(t.components[0].example.header_handle[0],'fixture-handle')
  assert.equal(t.language,'en_US');assert.ok(['UTILITY','MARKETING'].includes(t.category))
  const result={...t,id:String(created.length+1),status:'PENDING'};created.push(result);return response(result)
 }
 throw Error('Unexpected path '+path)
}
try{
 fs.writeFileSync(local,fs.readFileSync(source,'utf8').replace(/^import \{ createClient \} from [^\n]+/,'const createClient=globalThis.__mockClient'))
 await build({entryPoints:[local],outfile:out,bundle:true,platform:'node',format:'esm',logLevel:'silent'})
 await import('../'+out)
 const request=(body={},authorized=true)=>handler(new Request('https://fixture.invalid',{method:'POST',headers:authorized?{Authorization:'Bearer fixture'}:{},body:JSON.stringify(body)}))
 assert.equal((await request({},false)).status,401)
 role='manager';assert.equal((await request({action:'submit_templates',confirmed:true})).status,403)
 assert.equal((await request()).status,403);assert.equal(calls.length,0)
 communicationAccess=true;assert.equal((await request({action:'submit_templates',confirmed:true})).status,403);assert.equal(calls.length,0)
 role='owner';assert.equal((await request({action:'submit_templates',confirmed:false})).status,403)
 assert.equal(calls.length,0)
 const check=await (await request()).json();assert.equal(check.state,'verified');assert.equal(created.length,0)
 const result=await (await request({action:'submit_templates',confirmed:true})).json()
 assert.equal(result.state,'template_results');assert.equal(created.length,2);assert.ok(result.templates.every(t=>t.status==='PENDING'))
 await request({action:'submit_templates',confirmed:true});assert.equal(created.length,2)
 assert.equal((await (await request()).json()).setup.length,2)
 console.log('PASS owner-only confirmation, verified WABA and app, JPEG samples, both templates, safe duplicate retry, status check, never sends messages')
}finally{fs.rmSync(local,{force:true});fs.rmSync(out,{force:true})}
