import {createHash,createHmac,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {transformSync} from 'esbuild'
import {route} from '../integrations/stayb-webhook/route.mjs'

const recipient=process.env.TEST_OWNER_PHONE
assert.ok(recipient)
const read=f=>readFileSync(f,'utf8').replace(/^import .*$/gm,'')
const edge=transformSync(read('supabase/functions/stayb-owner-delivery/index.ts'),{loader:'ts'}).code
let handler,claims=true,available=true
const writes=[]
const db={rpc:async(name,args)=>{writes.push([name,args]);return {data:available}}}
new Function('Deno','createClient','jwtVerify','createRemoteJWKSet',edge)(
 {env:{get:()=>''},serve:f=>{handler=f}},()=>db,async(token,keys,options)=>{
   assert.equal(token,'mock')
   assert.match(options.subject,/stayb-bot-live-webhook:environment:production$/)
   return {payload:claims?{project_id:'prj_TxX5dZbViLAvDXOMHzvJBIbF1Jeh',owner_id:'team_Oq36I4Wk0copOzhjfAoEt7XC'}:{}}
 },()=>({}))
const hook=read('integrations/stayb-webhook/api/webhook.mjs').replaceAll('export ','')
const post=new Function('process','createHash','createHmac','timingSafeEqual','getVercelOidcToken','legacy','route','fetch','console',hook+'\nreturn POST')(
 {env:{META_APP_SECRET:'fixture'}},createHash,createHmac,timingSafeEqual,async()=>'mock',{},route,async(url,opts)=>{
   assert.ok(url.endsWith('/stayb-owner-delivery'))
   assert.ok(!opts.body.includes(recipient))
   return handler(new Request(url,opts))
 },{error(){}})
async function run({phone=recipient,sender='1539168735945069',key='fixture',status='failed'}={}){
 const value={metadata:{phone_number_id:sender},statuses:[{recipient_id:phone,id:'wamid.fake',status,timestamp:'1700000000',errors:[{code:131042}]}]}
 const body=JSON.stringify({object:'whatsapp_business_account',entry:[{id:'2138978976760031',changes:[{field:'messages',value}]}]})
 const sig='sha256='+createHmac('sha256',key).update(body).digest('hex')
 return (await post(new Request('https://fixture.invalid',{method:'POST',body,headers:{'x-hub-signature-256':sig}}))).status
}
assert.equal(await run({key:'invalid'}),403)
for(const opts of [{sender:'invalid'},{status:'invalid'}])assert.equal(await run(opts),200)
claims=false
assert.equal(await run(),503)
assert.equal(writes.length,0)
claims=true
assert.equal(await run(),200)
const receipt=['stayb_dispatch',{op:'event',p:{id:'wamid.fake',status:'failed',time:1700000000,code:131042}}]
assert.deepEqual(writes,[receipt,['stayb_test_event',{p_id:'wamid.fake',p_status:'failed',p_time:1700000000,p_code:131042}]])
writes.length=0
assert.equal(await run({phone:'10000000000'}),200)
assert.deepEqual(writes,[receipt])
available=false
assert.equal(await run(),503)
console.log('PASS signed webhook, sender and recipient filters, mocked OIDC claims, delivery RPC and redelivery')
