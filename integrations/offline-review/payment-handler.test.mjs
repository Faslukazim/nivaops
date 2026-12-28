import {build} from 'esbuild'
import assert from 'node:assert/strict'
import test from 'node:test'
test('Edge handler uses one POST, recovers via GET and denies unclaimed links',async()=>{
 const bundle=await build({entryPoints:['supabase/functions/create-payment-link/index.ts'],bundle:true,write:false,plugins:[{name:'stub',setup(b){
 b.onResolve({filter:/^jsr:/},()=>({path:'stub',namespace:'fake'}))
 b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export const createClient=()=>mock'}))
 }}]})
 let handler,claim,blocked=false,saved=false
 const calls=[]
 const row={id:'bill',amount:7500,status:'unpaid',properties:{organization_id:'fixture'}}
 const mock={
 auth:{getUser:async()=>({data:{user:{id:'test'}}})},
 from(){let updating=false;return {select(){return this},eq(){return this},is(){return this},
 update(fields){assert.equal(fields.payment_link_id,'plink_dummy');updating=true;return this},
 maybeSingle(){if(updating)saved=true;return {data:row}}}},
 rpc(name,args){
 if(name==='get_org_razorpay_credentials')return {data:{key_id:'fixture',key_secret:'fixture'}}
 assert.equal(name,'stayb_claim_ordinary_payment_link')
 assert.equal(args.expected_paise,750000)
 if(blocked)return {error:true}
 const created=!claim;claim??=args.claim_id;return {data:{id:claim,created}}
 }}
 const transport=async(url,opts)=>{
 calls.push(opts.method||'GET')
 if(opts.method==='POST'){assert.equal(JSON.parse(opts.body).reference_id,claim);throw Error('lost response')}
 assert.equal(new URL(url).searchParams.get('reference_id'),claim)
 return Response.json({payment_links:[{amount:750000,currency:'INR',id:'plink_dummy',status:'created',short_url:'https://rzp.io/dummy',reference_id:claim}]})
 }
 new Function('Deno','mock','fetch',bundle.outputFiles[0].text)({serve:f=>handler=f,env:{get:()=>''}},mock,transport)
 const invoke=()=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({paymentRecordId:row.id,amount:7500})}))
 assert.equal((await invoke()).status,502)
 assert.equal(saved,false)
 assert.equal((await invoke()).status,200)
 assert.equal(saved,true)
 blocked=true
 assert.equal((await invoke()).status,409)
 assert.deepEqual(calls,['POST','GET'])
})
