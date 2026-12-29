import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'
const helper=new URL('../supabase/functions/stayb-announcement-readiness/utility-templates.ts',import.meta.url)
const helperOutput=await build({entryPoints:[helper.pathname],bundle:true,format:'esm',write:false,platform:'node'})
const {utilityTemplateDefinitions:defs,utilityTemplateComponents:components,utilityTemplateMatches:matches}=await import('data:text/javascript;base64,'+Buffer.from(helperOutput.outputFiles[0].text).toString('base64'))
const url='https://test.invalid'
process.env.SUPABASE_URL=url;process.env.SUPABASE_SERVICE_ROLE_KEY='MOCK';process.env.SUPABASE_ANON_KEY='MOCK';process.env.WHATSAPP_ACCESS_TOKEN='MOCK'
let handler,role='owner',communicationAccess=true,calls,rows,sender=true,brokenLookup=false,unknownPost=false,lookupPaging=false
globalThis.Deno={env:{get:k=>process.env[k]},serve:fn=>{handler=fn}}
globalThis.__testCreateClient=()=>({
  rpc:async(name,args)=>({data:name==='finance_allowed'&&args.capability==='communications'&&communicationAccess}),
  auth:{getUser:async token=>({data:{user:token==='ok'?{id:'mock-owner'}:null}})},
  from:()=>({select:()=>({eq(){return this},in(){return this},limit(){return this},maybeSingle:async()=>({data:{role}})})})
})
globalThis.fetch=async(input,init={})=>{
  const u=new URL(input),method=init.method||'GET',p=u.pathname
  calls.push({method,p,q:Object.fromEntries(u.searchParams),body:init.body})
  assert(!p.endsWith('/messages'),'must never send messages')
  assert(!p.endsWith('/subscribed_apps'),'utility registration does not need image upload')
  assert(!p.endsWith('/uploads'),'utility registration does not upload')
  if(p.endsWith('/phone_numbers'))return Response.json({data:sender?[{id:'1539168735945069',display_phone_number:'918137010627'}]:[]})
  if(p.endsWith('/owned_whatsapp_business_accounts'))return Response.json({data:[]})
  if(p.endsWith('/message_templates')&&method==='GET'){
    if(brokenLookup)throw Error('lookup failed')
    const name=u.searchParams.get('name')
    return Response.json({data:name?rows.filter(t=>t.name===name):rows,...(lookupPaging&&name?{paging:{next:'next'}}:{})})
  }
  if(p.endsWith('/message_templates')&&method==='POST'){
    const body=JSON.parse(init.body)
    assert.equal(body.category,'UTILITY');assert.equal(body.allow_category_change,false)
    assert(defs.some(d=>d.name===body.name))
    assert.equal(body.language,'en_US')
    assert.match(body.components[0].text,/StayB/)
    assert(body.components[0].example.body_text[0].every(s=>typeof s==='string'))
    assert(!body.components[0].text.includes('password'))
    rows.push({...body,status:'PENDING'})
    if(unknownPost)throw Error('lost response')
    return Response.json({id:'FAKE',status:'PENDING',category:'UTILITY'})
  }
  throw Error('Unexpected network mock '+p)
}
const file=new URL('../supabase/functions/stayb-announcement-readiness/index.ts',import.meta.url)
const source=readFileSync(file,'utf8').replace("import { createClient } from 'jsr:@supabase/supabase-js@2'","const createClient=globalThis.__testCreateClient")
const result=await build({stdin:{contents:source,resolveDir:new URL('.',file).pathname,loader:'ts'},bundle:true,format:'esm',platform:'node',write:false})
await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'))
async function run(body,token='ok'){
 calls=[]
 const req=new Request(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
 const res=await handler(req)
 return {status:res.status,data:await res.json()}
}
function reset(){role='owner';rows=[];sender=true;brokenLookup=false;unknownPost=false;lookupPaging=false}
const submit={action:'submit_utility_templates',confirmed:true}
const posts=()=>calls.filter(c=>c.method==='POST')
let tests=0
assert.equal(defs.length,5);assert.equal(new Set(defs.map(d=>d.name)).size,5)
for(const def of defs){
 const n=Array.from(def.body.matchAll(/\{\{(\d+)\}\}/g)).map(m=>Number(m[1]))
 assert.deepEqual(n,def.examples.map((_,i)=>i+1))
 assert(!/^\s*\{\{|\}\}\s*$/.test(def.body))
 assert(def.body.length<1024)
 assert(matches(def,{...def,components:components(def)}))
 assert(!matches(def,{...def,category:'MARKETING',components:components(def)}))
 assert(!matches(def,{...def,components:[...components(def),{type:'FOOTER'}]}))
}
assert.equal(defs[1].button.url,'https://my.staybhostels.in/')
assert(!('example' in defs[1].button));tests+=32
reset();let r=await run(submit);assert.equal(r.status,200);assert.equal(r.data.templates.length,5);assert.equal(posts().length,5);assert(r.data.templates.every(t=>t.status==='PENDING'));tests++
r=await run(submit);assert.equal(posts().length,0);assert(r.data.templates.every(t=>t.existing));tests++
r=await run({});assert.equal(r.data.utilityCatalog.length,5);assert(r.data.utilitySetup.every(t=>t.status==='PENDING'));assert.equal(posts().length,0);tests++
rows[1].components[1].buttons[0].url='https://test.invalid/{{1}}';r=await run(submit);assert.equal(r.data.templates.find(t=>t.name===defs[1].name).status,'REVIEW_EXISTING');assert.equal(posts().length,0);tests++
rows[2].category='MARKETING';r=await run(submit);assert.equal(r.data.templates.find(t=>t.name===defs[2].name).status,'REVIEW_EXISTING');assert.equal(posts().length,0);tests++
reset();role='manager';r=await run(submit);assert.equal(r.status,403);assert.equal(calls.length,0);tests++
r=await run({});assert.equal(r.status,200);assert.equal(r.data.canSubmit,false);tests++
communicationAccess=false;r=await run({});assert.equal(r.status,403);assert.equal(calls.length,0);tests++;communicationAccess=true;
reset();r=await run({action:'submit_utility_templates'});assert.equal(r.status,403);assert.equal(calls.length,0);tests++
r=await run(submit,'bad');assert.equal(r.status,401);assert.equal(calls.length,0);tests++
r=await run({action:'unknown'});assert.equal(r.status,400);assert.equal(calls.length,0);tests++
reset();sender=false;r=await run(submit);assert.equal(r.data.state,'account_unverified');assert.equal(posts().length,0);tests++
reset();brokenLookup=true;r=await run(submit);assert(r.data.templates.every(t=>t.status==='REQUEST_FAILED'));assert.equal(posts().length,0);tests++
reset();lookupPaging=true;r=await run(submit);assert(r.data.templates.every(t=>t.status==='REQUEST_FAILED'));assert.equal(posts().length,0);tests++
reset();unknownPost=true;r=await run(submit);assert(r.data.templates.every(t=>t.status==='REQUEST_UNKNOWN'));assert.equal(posts().length,5);tests++
unknownPost=false;r=await run(submit);assert.equal(posts().length,0);assert(r.data.templates.every(t=>t.status==='PENDING'));tests++
reset();r=await run({});assert(r.data.utilitySetup.every(t=>t.status==='MISSING'));assert.equal(posts().length,0);tests++
await build({stdin:{contents:readFileSync(new URL('../src/AnnouncementAdmin.jsx',import.meta.url),'utf8'),loader:'jsx'},bundle:false,write:false,format:'esm'})
console.log('Passed '+tests+' assertions/scenarios; admin JSX parsed. All networking is mocked.')
