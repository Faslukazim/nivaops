// Local Docker only. Never connects to a remote Supabase URL.
import {spawnSync,spawn,execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const container='nivaops_catalog_rehearsal'
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8'}).trim()
const config=JSON.parse(docker('inspect','--format','{{json .HostConfig.NetworkMode}}',container))
assert.equal(config,'none')
const db='fixture_'+randomUUID().replaceAll('-','')
const cmd=name=>['exec','-i',container,'psql','-qXAt','-U','postgres','-v','ON_ERROR_STOP=1','-d',name]
const sql=(input,name=db)=>execFileSync('docker',cmd(name),{input,encoding:'utf8'}).trim()
assert.equal(sql("select current_setting('cron.launch_active_jobs')||current_setting('listen_addresses');",'postgres'),'off')
const files=['early-receipt.sql','money-sources-candidate.sql','finance-period-extension.sql'].map(f=>'integrations/offline-review/'+f)
const fixture=readFileSync('integrations/offline-review/payment-catalog.sql','utf8')
const migration=files.map(f=>readFileSync(f,'utf8')).join('\n')
assert.equal(migration,readFileSync('supabase/migrations/20261228180242_stayb_extension_receipts.sql','utf8'))
sql(['begin;',migration,fixture,'rollback;'].join('\n'),'postgres')
console.log('Catalog checkout and renewal passed')
const prefix="begin;set local timezone='Asia/Kolkata';set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000099';set local role authenticated;"
const seed=fixture.split('set local role authenticated;')[0]
const body=fixture.split('set local role authenticated;')[1].split('end $$;')[0]
const receipt=body.split(' resolved:=')[0]+'end $$;'
const renewal=body.split(' perform public.stayb_post_extension')[0]+'end $$;'
const checkout=fixture.split('set local role authenticated;')[3].split(' perform public.stayb_post_extension')[0]
const refundSeed=checkout.replace("'amount',400000","'amount',450000").replace("'balance',0","'balance',-50000").split(' if (resolved')[0]+'end $$;'
const post="select public.stayb_post_extension(id,public.stayb_extension_projection_snapshot(array[id])->'projections'->0->>'revision',true) from payment_records where month='2026-12';"
const refund=`select public.stayb_record_extension_refund(jsonb_build_object('billId',id,'stayId',occupancy_id,'orgId','d58a3cb8-9b68-4947-b743-0da9f0e27a41','id',gen_random_uuid(),'amount',50000,'date','2026-12-28','method','upi','reference','REFUND'||gen_random_uuid(),'reason','Synthetic only','actualRefundConfirmed',true,'expectedRevision',public.stayb_extension_projection_snapshot(array[id])->'projections'->0->>'revision','expectedRefund',50000)) from payment_records where month='2026-12';`
const booking="select public.manage_reservation(jsonb_build_object('action','save','id',gen_random_uuid(),'room',room_id,'bed',bed_id,'details','{}'::jsonb,'name','Synthetic arrival','phone','9999999992','joining',current_date+1,'rent',7500,'fee',500,'deposit',500,'due',3,'expected',0,'payment',4250,'method','Cash','accepted',true,'verified',true,'history','[]'::jsonb)) from occupancies;"
const ddl=execFileSync('docker',['exec',container,'pg_dump','-U','supabase_admin','--schema-only','--no-owner','-n','auth','-n','public','-n','nivaops_review','-n','stayb_admission_private','postgres'],{encoding:'utf8',maxBuffer:5000000})
sql('create database '+db+' template template1;','postgres')
try{
 execFileSync('docker',cmd(db),{input:"create schema extensions;create extension pgcrypto schema extensions;create extension if not exists supabase_vault;set check_function_bodies=off;\n"+ddl.replace(/^ALTER DEFAULT PRIVILEGES .*$/gm,'').replace('CREATE SCHEMA public;', 'CREATE SCHEMA IF NOT EXISTS public;'),encoding:'utf8'})

 sql('begin;'+migration+'\n'+seed+'commit;')
 assert.equal(sql("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname ~ '^stayb_.*(extension|ordinary_payment_link|property_rent_cash)' and (has_function_privilege('anon',oid,'execute') or has_function_privilege('service_role',oid,'execute') or not has_function_privilege('authenticated',oid,'execute'))"),'0')
 // Validate the real period guard before committing any synthetic receipt.
 const closed="insert into nivaops_review.period_events(org,ym,closed,reason,actor) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','2026-12',true,'Synthetic closing only','00000000-0000-4000-8000-000000000099');"
 const rejected=spawnSync('docker',cmd(db),{input:'begin;'+closed+prefix.slice(6)+receipt+'rollback;',encoding:'utf8'})
 assert.match(rejected.stderr,/Receipt month is closed/)
 console.log('Closed receipt month rejected')
 const template=db
 async function race(label,setup,left,right,check){
 const db='race_'+randomUUID().replaceAll('-','')
 sql('create database '+db+' template '+template,'postgres')
 try{
 if(setup)sql(prefix+setup+'commit;',db)
 function concurrent(query){
  return new Promise((resolve,reject)=>{
   const p=spawn('docker',cmd(db),{windowsHide:true})
   let err=''
   p.stdout.resume()
   p.stderr.on('data',b=>{err+=b})
   p.on('error',reject)
   p.on('close',code=>resolve({code,err}))
   p.stdin.end(prefix+query+'select pg_sleep(0.6);commit;')
  })
 }

 const results=await Promise.all([concurrent(left),concurrent(right)])
 console.log(label,results.map(r=>r.code===0?'ok':r.err.split('\n')[0]))
 assert.equal(results.filter(r=>r.code===0).length,['provider','checkout','renewal'].includes(label)?2:1)
 if(label==='booking')assert.match(results.find(r=>r.code!==0).err,/Incoming bed booking|notice|occupied|available|departure/i)
 if(label==='provider'){
 sql("begin;set local role service_role;update payment_records set payment_link='https://fixture.invalid/link', payment_link_id='plink_synthetic' where month='2026-12' and status='unpaid' and payment_link_id is null; commit;",db)
 assert.equal(sql("select count(*) from payment_records where payment_link_id='plink_synthetic'",db),'1')
 }
 assert.equal(sql(check,db),'t',label)
 }finally{sql('drop database '+db,'postgres')}
 }
 if(!process.env.UI_ONLY){
 const provider="select public.stayb_claim_ordinary_payment_link(id,gen_random_uuid(),750000) from payment_records where month='2026-12';"
 await race('provider',"update occupancies set extension_from=null,notice_end_date=null;",provider,provider,'select count(*)=1 from nivaops_review.extension_provider_claims')
 await race('receipt','',receipt,receipt,'select count(*)=1 from nivaops_review.extension_early_receipts')
 await race('checkout',checkout+'end $$;',post,post,"select count(*)=1 from occupancies where status='ended'")
 await race('renewal',renewal,post,post,"select count(*)=1 from occupancies where notice_end_date is null and status='active'")
 await race('refund',refundSeed,refund,refund,'select count(*)=1 from nivaops_review.extension_actual_refunds')
 await race('booking',renewal,booking,"select pg_sleep(0.2);"+post,"select (exists(select from bookings where status='pending'))<>(exists(select from occupancies where notice_end_date is null))")
 await race('booking',renewal,"select pg_sleep(0.2);"+booking,post,"select (exists(select from bookings where status='pending'))<>(exists(select from occupancies where notice_end_date is null))")
 }
 if(process.env.PAYMENT_UI_DRIVER){
 const {testUI}=await import('./payment-ui-check.mjs')
 const {chromium}=await import(process.env.PAYMENT_UI_DRIVER)
 await testUI(q=>sql(prefix+q+'commit;'),chromium)
 }
}finally{sql('drop database '+db,'postgres')}
