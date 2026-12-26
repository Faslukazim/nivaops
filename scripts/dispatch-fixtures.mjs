import assert from 'node:assert/strict'
import fs from 'node:fs'
import {handle} from '../supabase/functions/stayb-announcement-send/handler.mjs'
export async function verifyDispatch(db,call,owner,staff,org,prop){
 await db.exec(fs.readFileSync('supabase/migrations/20261226061500_stayb_guarded_dispatch.sql','utf8'))
 const rpc=async(op,p)=>(await db.query('select public.stayb_dispatch($1,$2::jsonb) result',[op,JSON.stringify(p)])).rows[0].result
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role)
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
  storage:{from:()=>({download:async()=>({data:file})})},rpc:async(_,params)=>({data:await rpc(params.op,params.p)})}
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
 const preview=()=>invoke({...base,action:'review'})
 user=staff;assert.equal((await preview()).state,'denied');user=owner
 assert.equal((await invoke({...greeting,action:'review'})).state,'empty')
 mode='bad';assert.equal((await preview()).state,'template');mode='ok'
 const request=async()=>{const plan=await preview();assert.equal(plan.state,'review');return {...base,action:'send',confirmed:true,review:plan.review,expires:plan.expires}}
 const old=await request()
 assert.equal((await invoke({...old,to:'invalid'})).state,'invalid')
 assert.equal((await invoke({...old,confirmed:false})).state,'invalid')
 assert.equal((await invoke({...old,expires:1})).state,'invalid')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:false})
 assert.equal((await invoke(old)).state,'changed')
 assert.equal(posts.length,0)
 const batch=await request()
 assert.equal((await preview()).recipients.length,93)
 const race=await Promise.all([invoke(batch),invoke(batch)])
 let next=race.find(r=>r.next)?.next
 assert.ok(next)
 assert.equal(posts.length,10)
 assert.equal(new Set(posts.map(x=>x.to)).size,10)
 assert.ok(posts.every(x=>x.to!=='91'+ids[0].phone&&!JSON.stringify(x).includes('Never sent')))
 await invoke(batch)
 assert.equal(posts.length,10)
 const event=status=>rpc('event',{id:'wamid.fixture1',status,time:Math.floor(Date.now()/1000),code:null})
 await event('delivered');await event('sent')
 const summary=await invoke({draft:base.draft,action:'status'})
 assert.ok(summary.summary.some(x=>x.state==='delivered'&&x.count===1))
 const resume=token=>invoke({...base,action:'send',confirmed:true,...token})
 assert.equal((await resume({...next,mediaId:'999'})).state,'changed')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:true,verified:true})
 assert.equal((await resume(next)).state,'changed')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:false})
 const sizes=[10]
 while(next){
  const response=await resume(next)
  assert.equal(response.state,'submitted')
  sizes.push(response.count)
  next=response.next
 }
 assert.deepEqual(sizes,[10,10,10,10,10,10,10,10,10,3])
 assert.equal(new Set(posts.map(x=>x.to)).size,93)
 assert.equal((await preview()).state,'empty')
 await call('consent',{source:'monthly',...ids[0],category:'notice',allowed:true,verified:true})
 mode='timeout'
 const last=await request()
 assert.equal((await invoke(last)).state,'stopped')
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
 assert.equal((await invoke({...another,action:'send',confirmed:true,expires:fresh.expires,review:fresh.review})).code,131042)
 assert.equal((await preview()).state,'billing')
 assert.equal(posts.length,95)
 console.log('PASS 93 recipients in 10 signed batches, owner-only review, opt-out, fixed template, stale review, concurrency, cap, delivery and ambiguous send')
}
