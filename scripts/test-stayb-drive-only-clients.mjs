// Offline client routing/recovery tests. No Supabase/Drive network, no real records.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const prior=p=>execFileSync('git',['show','7bf04774598301a9a46febc251e95b17750c2d87:'+p],{encoding:'utf8'})
const checks=[]
const check=(ok,name)=>{if(!ok)throw Error(name);checks.push(name)}
const strip=s=>s.replace(/^import .*$/gm,'').replace(/export /g,'')
let reply
const lib=new Function('supabase',strip(read('src/lib/staybDriveId.js'))+'\nreturn {callStaybDriveId,staybDriveRecoveryMessage,staybDriveRefreshMessage,driveShortStayEnabled,stayBOrg}')({functions:{invoke:async()=>reply}})
check(lib.driveShortStayEnabled===true,'Drive mandatory independently of build environment')
for(const [code,expected] of [['refresh_form','55000'],['unavailable','unavailable'],['duplicate','23505'],['existing_booking','PST01'],['invalid','22023'],['busy','busy']]){
 reply={error:{context:{json:async()=>({code})}}}
 let caught
 try{await lib.callStaybDriveId('submit','fixture')}catch(e){caught=e}
 check(caught?.code===expected,code+' mapped correctly')
}
reply={data:{ok:true}}
check((await lib.callStaybDriveId('submit','fixture')).ok===true,'Successful response accepted')
const extract=s=>{const i=s.indexOf('async function submit('),end=s.indexOf('  return <main',i);if(i<0||end<0)throw Error('Missing submit handler');return s.slice(i,end)}
const file={size:16,type:'image/png',name:'fixture.png',arrayBuffer:async()=>new ArrayBuffer(16)}
const fields=new Map([['rules','on'],['name','Fixture'],['phone','9876543210'],['proof',file],['photo',file]])
const evt={currentTarget:{},preventDefault(){}}
let calls=[],err='',sent=null,retries=0,mode='success',legacyCalls=[]
const ctx={
 FormData:class{get(k){return fields.get(k)}},
 crypto:{randomUUID:()=>`fixture-${++retries}`,subtle:{digest:async()=>new Uint8Array(32).buffer}},
 encodeShortStayId:async()=> 'synthetic-base64',
 callStaybDriveId:async(op,id)=>{calls.push({op,id});if(mode==='unavailable')throw Object.assign(Error('unavailable'),{code:'unavailable'});if(mode==='refresh')throw Object.assign(Error('refresh'),{code:'55000'});if(mode==='badreply')return {};if(mode==='monthly-photo-fail'&&op==='monthly-photo')throw Error('timeout');return {ok:true}},
 supabase:{rpc:async n=>{legacyCalls.push(n);return {error:{code:'55000'}}},storage:{from:()=>({upload:async()=>{legacyCalls.push('storage');return {error:{statusCode:'403'}}}})}},
 staybDriveRecoveryMessage:lib.staybDriveRecoveryMessage,staybDriveRefreshMessage:lib.staybDriveRefreshMessage,
 setError:x=>err=x,setSent:x=>sent=x,setSaved:x=>sent=x,setRecovery:()=>{},setBusy:()=>{},setForm:()=>{},
 form:{},makeShortStayRequest:()=>({synthetic:true}),dateInIndia:()=> '2026-12-23',
 shortStayWhatsApp:()=> 'follow-up-url',shortStayRecoveryWhatsApp:()=> 'recovery-url',
 getDetails:()=>({synthetic:true}),posting:{current:false},submitting:{current:false},
 sent:false,saved:false,recovery:false,rulesSeen:true,driveAttempt:{current:null},attempt:{current:null},
 quote:{},invite:'fixture-invite',types:['image/png'],SHORT_ID_BUCKET:'fixture',uploaded:{current:false},driveShortStayEnabled:false
}
const build=(p,old=false)=>new Function(...Object.keys(ctx),extract(old?prior(p):read(p))+'\nreturn submit')(...Object.values(ctx))
let short=build('src/ShortStayRequest.jsx')
mode='unavailable';await short(evt);const first=calls.at(-1).id
check(!sent&&err===lib.staybDriveRecoveryMessage&&legacyCalls.length===0,'New short fails closed without false success or fallback')
mode='success';await short(evt)
check(sent==='follow-up-url'&&calls.at(-1).id===first,'Retry uses stable short ID')
sent=null;mode='badreply';await short(evt)
check(!sent&&err===lib.staybDriveRecoveryMessage,'Missing ok cannot indicate saved')
sent=null;mode='refresh';await short(evt)
check(!sent&&err===lib.staybDriveRefreshMessage,'Refresh failure gives explicit recovery instructions')
let invite=build('src/ShortStayAdmission.jsx')
mode='unavailable';await invite(evt)
check(!sent&&err===lib.staybDriveRecoveryMessage&&legacyCalls.length===0,'Invite fails closed, no legacy upload')
mode='success';await invite(evt)
check(sent===true&&calls.at(-1).id==='fixture-invite','Invite retries same invite')
sent=null;mode='monthly-photo-fail';let monthly=build('src/MonthlyStayAdmission.jsx');await monthly(evt);const mid=calls.at(-1).id
check(!sent&&err===lib.staybDriveRecoveryMessage,'Monthly partial upload not shown submitted')
mode='success';await monthly(evt)
check(sent===true&&calls.slice(-2).every(x=>x.id===mid),'Monthly two-phase retry retains same ID')
sent=null;err='';legacyCalls=[]
await build('src/ShortStayRequest.jsx',true)(evt)
check(!sent&&legacyCalls.join()==='stayb_short_request_with_id'&&/Could not save/.test(err),'Cached short 55000 fails without false WhatsApp success')
legacyCalls=[];err=''
await build('src/ShortStayAdmission.jsx',true)(evt)
check(!sent&&legacyCalls.join()==='storage'&&/Could not submit/.test(err),'Cached invite 403 fails before finalize')
const serviceClient={storage:{from:()=>({upload:async path=>{calls.push('legacy:'+path);return {}},createSignedUrl:async()=>({data:{signedUrl:'fixture'}})})},from:t=>({insert:x=>({select:()=>({single:async()=>{calls.push('insert:'+t);return {data:x}}})}),update:()=>({eq:async()=>{calls.push('update:'+t);return {}}})})}
const staff=async(kind)=>{calls.push('drive:'+kind);if(mode==='fail')throw Error('Drive unavailable');return kind==='tenant'?{path:'drive-ref'}:{record:{id:'fixture-record'}}}
const org='fixture-stayb', svc=new Function('supabase','stayBOrg','storeStaybStaffId','crypto',strip(read('src/services/incomeService.js'))+'\nreturn {addIncomeRecord,attachTenantId}')(serviceClient,org,staff,{randomUUID:()=> 'guest-fixture'})
const record={type:'day_guest',name:'fixture'}
calls=[];mode='success'
check(await svc.attachTenantId(org,'tenant',file)==='drive-ref'&&calls.join()==='drive:tenant','StayB tenant Drive only')
calls=[];mode='fail';try{await svc.attachTenantId(org,'tenant',file)}catch{}
check(calls.join()==='drive:tenant','StayB tenant failure no legacy write')
calls=[];try{await svc.addIncomeRecord('property',org,record,file)}catch{}
check(calls.join()==='drive:day_guest','StayB day guest failure no income insert/fallback')
calls=[];mode='success'
check((await svc.addIncomeRecord('property',org,record,file)).id==='fixture-record'&&calls.join()==='drive:day_guest','StayB day guest atomic Drive call')
calls=[]
check(await svc.attachTenantId('other-org','tenant',file)==='other-org/tenant.png'&&calls.join()==='legacy:other-org/tenant.png,update:tenants','Other-org tenant unchanged')
calls=[];await svc.addIncomeRecord('property','other-org',record,file)
check(calls.join()==='legacy:other-org/guest-fixture.png,insert:income_records','Other-org day guest unchanged')
calls=[];await svc.addIncomeRecord('property',org,{type:'extra_charge'})
check(calls.join()==='insert:income_records','Non-ID finance unaffected')
check(!read('src/ShortStayRequest.jsx').includes('stayb_short_request_with_id'),'Current short source has no legacy RPC')
check(!read('src/ShortStayAdmission.jsx').includes('.upload('),'Current invite source has no legacy Storage write')
check(read('src/App.jsx').includes('do not add the tenant again'),'Post-admission recovery says do not duplicate tenant')
check(read('src/ShortStayAdmissionsPanel.jsx').includes("supabase.storage.from(SHORT_ID_BUCKET).download"),'Legacy invite read preserved')
check(read('src/BookingPortal.jsx').includes("stayb_short_request_id"),'Legacy short request read preserved')
for(const name of checks)console.log('PASS: '+name)
console.log(checks.length+' checks passed.')
