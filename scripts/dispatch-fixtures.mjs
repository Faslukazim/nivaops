import assert from 'node:assert/strict'
import fs from 'node:fs'
import {handle} from '../supabase/functions/stayb-announcement-send/handler.mjs'
export async function verifyDispatch(db,call,owner,staff,org,prop){
 await db.exec(fs.readFileSync('supabase/migrations/20261226061500_stayb_guarded_dispatch.sql','utf8'))
 const rpc=async(op,p)=>(await db.query('select public.stayb_dispatch($1,$2::jsonb) result',[op,JSON.stringify(p)])).rows[0].result
 await db.exec(`create schema net; create schema cron; create table mock_requests(body jsonb);
 create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns void language sql as 'insert into public.mock_requests values($3)';
 create function cron.schedule(text,text,text) returns int language sql as 'select 1';`)
 await db.exec(fs.readFileSync('supabase/migrations/20261226064000_stayb_background_announcements.sql','utf8'))
 const job=async(op,p)=>(await db.query('select public.stayb_announcement_job($1,$2::jsonb) result',[op,JSON.stringify(p)])).rows[0].result
 const tick=()=>db.exec('select nivaops_review.announcement_tick()')
 const tickets=async()=> (await db.query('delete from mock_requests returning body')).rows.map(x=>x.body)
 await tick()
 assert.deepEqual(await tickets(),[])
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role)
  await assert.rejects(job('take',{}),/permission denied/)
  await assert.rejects(rpc('status',{actor:owner}),/permission denied/)
  await db.exec('reset role')
 }
 const ids=[]
 for(let i=0;i<94;i++){
  const id=crypto.randomUUID(),phone='89999999'+String(i).padStart(2,'0')
  ids.push({stay:id,phone})
  await db.query("insert into tenants values($1,'Fixture',$2,'active',$3)",[id,phone,org])
  await db.query("insert into occupancies values($1,$1,$2,null,'active',current_date)",[id,prop])
  await call('consent',{source:'monthly',stay:id,phone,category:'notice',allowed:true,verified:true})
 }
 const file=new Blob([new Uint8Array([255,216,255,217])],{type:'image/jpeg'})
 const poster=Buffer.from(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())).toString('hex')
 const save=async category=>{
  const res=await call('save',{category,audience:'stayb',recipient_group:'monthly',title:'Fixture',body:'Never sent',media:true})
  return {draft:res.saved,version:res.drafts.find(d=>d.id===res.saved).updated_at,poster}
 }
 const base=await save('notice'),greeting=await save('marketing')
 await assert.rejects(rpc('review',{...base,actor:staff}),/Owner required/)
 let user=owner,mode='ok',posts=[]
 const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:{role:user===owner?'owner':'staff'}})}
 const client={auth:{getUser:async()=>({data:{user:{id:user}}})},from:()=>chain,
  storage:{from:()=>({download:async()=>({data:file})})},rpc:async(name,params)=>({data:await (name==='stayb_dispatch'?rpc:job)(params.op,params.p)})}
 const invoke=async body=>(await handle(new Request('https://fixture.invalid',{method:'POST',headers:{authorization:'Bearer fake',origin:'https://nivaops.vercel.app'},body:JSON.stringify(body)}),client,'fake')).json()
 globalThis.fetch=async(url,opts)=>{
  if(url.includes('phone_numbers'))return Response.json({data:[{id:'1539168735945069',display_phone_number:'918137010627'}]})
  if(url.includes('message_templates'))return Response.json({data:[{name:'stayb_resident_service_image',category:mode==='bad'?'MARKETING':'UTILITY',language:'en_US',status:'APPROVED',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'StayB resident service notice. Please see the attached update regarding your stay.'}]}]})
  if(url.endsWith('/media'))return Response.json({id:'123'})
  assert.ok(url.endsWith('/1539168735945069/messages'))
  posts.push(JSON.parse(opts.body))
  if(mode==='timeout')throw Error()
  if(mode==='reject')return Response.json({error:{code:131042}},{status:400})
  return Response.json({messages:[{id:'wamid.fixture'+posts.length}]})
 }
 const worker=async body=>(await handle(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body)}),client,'fake')).status
 const step=async()=>{
  await tick();await tick()
  const requests=await tickets()
  assert.equal(requests.length,1)
  assert.equal(await worker(requests[0]),204)
  assert.equal(await worker(requests[0]),403)
 }
 const preview=()=>invoke({...base,action:'review'})
 user=staff;assert.equal((await preview()).state,'denied');user=owner
 assert.equal((await invoke({...greeting,action:'review'})).state,'empty')
 mode='bad';assert.equal((await preview()).state,'template');mode='ok'
 const request=async()=>{const plan=await preview();assert.equal(plan.state,'review');return {...base,action:'queue',confirmed:true,review:plan.review,expires:plan.expires}}
 const old=await request()
 assert.equal((await invoke({...old,to:'invalid'})).state,'invalid')
 assert.equal((await invoke({...old,confirmed:false})).state,'invalid')
 assert.equal((await invoke({...old,expires:1})).state,'invalid')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:false})
 assert.equal((await invoke(old)).state,'changed')
 assert.equal(posts.length,0)
 const status=async()=> (await invoke({action:'status',draft:base.draft})).job
 assert.equal(await worker({ticket:crypto.randomUUID()}),403)
 // Two independently queued drafts must not trigger concurrent workers.
 await db.exec('begin')
 const expiry=Date.now()+300000
 await job('queue',{...base,actor:owner,expires:expiry,approval:'fixture-other-a',review:'fixture',total:10})
 await job('queue',{...greeting,actor:owner,expires:expiry,approval:'fixture-other-b',review:'fixture',total:10})
 await tick(); await tick()
 assert.equal((await tickets()).length,1)
 assert.equal((await db.query("select count(*)::int n from nivaops_review.announcement_job where state='queued'")).rows[0].n,1)
 assert.equal(posts.length,0)
 await db.exec('rollback')
 // One approval followed exclusively by scheduler invocations. No browser
 // request, owner token, or client continuation is used by the worker.
 await db.exec('begin')
 await invoke(await request())
 for(let i=0;i<10;i++)await step()
 assert.equal(posts.length,93)
 assert.equal((await status()).state,'completed')
 assert.equal((await status()).accepted,93)
 await db.exec('rollback')
 posts=[]
 await db.exec('begin')
 await invoke(await request())
 await tick()
 const [lost]=await tickets()
 const running=await job('take',lost)
 await invoke({action:'stop',draft:base.draft,id:(await status()).id})
 assert.equal((await status()).state,'stopping')
 await job('finish',{lease:running.lease,state:'submitted',count:10,next:{review:'ignored'}})
 await tick()
 assert.equal((await status()).state,'stopped')
 assert.equal((await tickets()).length,0)
 await db.exec('rollback')
 await db.exec('begin')
 await invoke(await request())
 await tick()
 const [expired]=await tickets()
 await db.exec("update nivaops_review.announcement_job set changed_at=now()-interval '4 minutes'")
 await tick()
 assert.equal((await status()).state,'paused')
 assert.equal(await worker(expired),403)
 await db.exec('rollback')
 const canceled=await request()
 await invoke(canceled)
 await tick()
 const [pending]=await tickets()
 await invoke({action:'stop',draft:base.draft,id:(await status()).id})
 assert.equal(await worker(pending),403)
 await invoke(canceled)
 assert.equal((await status()).state,'stopped')
 assert.equal(posts.length,0)
 const batch=await request()
 assert.equal((await preview()).recipients.length,93)
 await Promise.all([invoke(batch),invoke(batch)])
 assert.equal(posts.length,0)
 assert.equal((await status()).state,'queued')
 await step()
 assert.equal(posts.length,10)
 assert.ok(posts.every(x=>x.to!=='91'+ids[0].phone&&!JSON.stringify(x).includes('Never sent')))
 const event=status=>rpc('event',{id:'wamid.fixture1',status,time:Math.floor(Date.now()/1000),code:null})
 await event('delivered');await event('sent')
 const summary=await invoke({draft:base.draft,action:'status'})
 assert.ok(summary.summary.some(x=>x.state==='delivered'&&x.count===1))
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:true,verified:true})
 await step()
 assert.equal((await status()).state,'paused')
 assert.equal(posts.length,10)
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:false})
 await invoke(await request())
 const sizes=[10]
 for(let i=0;i<9;i++){
  const before=posts.length
  await step()
  sizes.push(posts.length-before)
 }
 assert.equal((await status()).state,'completed')
 await tick();assert.deepEqual(await tickets(),[])
 assert.deepEqual(sizes,[10,10,10,10,10,10,10,10,10,3])
 assert.equal(new Set(posts.map(x=>x.to)).size,93)
 assert.equal((await preview()).state,'empty')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:true,verified:true})
 mode='timeout'
 const last=await request()
 await invoke(last);await step();assert.equal((await status()).state,'paused')
 await invoke(last)
 assert.equal(posts.length,94)
 assert.ok((await rpc('status',{...base,actor:owner})).some(x=>x.state==='unknown'))
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:true,verified:true})
 mode='reject'
 const another=await save('notice')
 const plan=await invoke({...another,action:'review'})
 assert.equal(plan.state,'empty')
 await db.exec("update nivaops_review.announcement_attempt set claimed_at=now()-interval '25 hours'")
 const fresh=await invoke({...another,action:'review'})
 await invoke({...another,action:'queue',confirmed:true,expires:fresh.expires,review:fresh.review});await step()
 assert.equal((await preview()).state,'billing')
 assert.equal(posts.length,95)
 console.log('PASS 93 recipients in 10 signed batches, owner-only review, opt-out, fixed template, stale review, concurrency, cap, delivery and ambiguous send')
}
