import assert from 'node:assert/strict'
import fs from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {handle} from '../supabase/functions/stayb-owner-image-test/handler.mjs'
const recipient=process.env.TEST_OWNER_PHONE
assert.ok(recipient,'Provide the pinned owner number locally for mock tests')
const pg=new PGlite()
await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;')
await pg.exec(fs.readFileSync('supabase/migrations/20261224202038_stayb_owner_message_test.sql','utf8'))
for(const role of ['anon','authenticated']){
 await pg.exec('set role '+role)
 await assert.rejects(pg.exec('insert into public.stayb_owner_message_test default values'))
 await assert.rejects(pg.exec('select * from public.stayb_owner_message_test'))
 await pg.exec('reset role')
}
await pg.exec('set role service_role; insert into public.stayb_owner_message_test(singleton) values(true)')
await assert.rejects(pg.exec('insert into public.stayb_owner_message_test default values'),e=>e.code==='23505')
await pg.exec("update public.stayb_owner_message_test set state='accepted',wamid='wamid.mock' returning state")
await pg.close()
let role='owner',saved=null,posts=[],mode='ok',calls=0
const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:saved}),
 insert:async()=>{if(saved)return {error:{code:'23505'}};saved={state:'pending'};return {}},
 update:r=>{saved=r;return chain},single:async()=>({data:saved})}
const db={auth:{getUser:async jwt=>({data:{user:jwt==='valid'?{id:'user'}:null}})},from:t=>{
 if(t==='memberships')return {...chain,select(){return this},eq(){return this},maybeSingle:async()=>({data:{role}})}
 assert.equal(t,'stayb_owner_message_test');return chain
}}
globalThis.fetch=async(url,opts)=>{
 calls++
 if(url.includes('/2138978976760031/phone_numbers'))return Response.json({data:[{id:'1539168735945069',display_phone_number:mode==='wrong'?'9633310117':'918137010627'}]})
 if(url.includes('/2138978976760031/message_templates'))return Response.json({data:[{name:'stayb_resident_service_image',status:'APPROVED',language:'en_US',category:mode==='marketing'?'MARKETING':'UTILITY',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'StayB resident service notice. Please see the attached update regarding your stay.'}]}]})
 posts.push([url,JSON.parse(opts.body)])
 if(mode==='timeout')throw Error()
 if(mode==='reject')return Response.json({error:{code:131042,message:'private'}},{status:400})
 return Response.json({messages:[{id:'wamid.mock'}]})
}
const send={action:'send_once',confirmed:true}
const request=(body=send,jwt='valid',phone=recipient)=>handle(new Request('https://example.invalid',{method:'POST',headers:{origin:'https://nivaops.vercel.app',authorization:'Bearer '+jwt},body:JSON.stringify(body)}),db,phone,'mock')
assert.equal((await request(send,'invalid')).status,401)
role='manager';assert.equal((await request()).status,403);role='owner'
for(const body of [{...send,to:'other'},{...send,recipients:[]},{action:'send_once'},{}])assert.equal((await request(body)).status,400)
assert.equal((await (await request({action:'status'})).json()).state,'ready')
assert.equal((await (await request(send,'valid','other')).json()).state,'unavailable')
assert.equal(calls,0)
for(mode of ['wrong','marketing'])await request()
assert.equal(posts.length,0)
mode='ok'
await Promise.all([request(),request(),request()])
assert.equal((await (await request()).json()).wamid,'wamid.mock')
assert.equal(posts.length,1)
const [url,p]=posts[0]
assert.equal(url,'https://graph.facebook.com/v25.0/1539168735945069/messages')
assert.ok(p.to===recipient)
assert.equal(p.template.name,'stayb_resident_service_image')
assert.equal(p.template.components[0].parameters[0].image.link,'https://nivaops.vercel.app/stayb-owner-check-v1.jpg')
for(mode of ['timeout','reject']){
 saved=null
 const r=await (await request()).json()
 assert.equal(r.state,mode==='reject'?'rejected':'unknown')
 assert.ok(!JSON.stringify(r).includes('private'))
 await request()
}
assert.equal(posts.length,3)
console.log('PASS owner, pinned destination, account, Utility, concurrency, replay, errors and SQL permissions')
