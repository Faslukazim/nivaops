import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs'; import assert from 'node:assert/strict';
import {attachVerifiedProjection} from '../../src/utils/extensionProjection.mjs';
const db=new PGlite();
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const [org,prop,stay,tenant,bill,owner,staff,otherOrg,otherOwner,otherProp,otherStay,otherBill,otherTenant,unlinkedStay,unlinkedBill,unlinkedTenant,attempt,attempt2]=Array.from({length:18},(_,i)=>id(i+1));
const q=(sql,args=[])=>db.query(sql,args); const exec=sql=>db.exec(sql);
await exec(`
create role anon; create role authenticated; create role service_role;
create schema auth; grant usage on schema auth to authenticated,anon,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
create table public.memberships(id uuid default gen_random_uuid(), user_id uuid, organization_id uuid, role text, rights text[]);
create table public.properties(id uuid primary key, organization_id uuid);
create table public.occupancies(id uuid primary key, property_id uuid references properties, tenant_id uuid, status text,
 end_date date, notice_end_date date, extension_from date, extension_no_food bool, extension_daily_rate smallint,
 monthly_rent numeric(10,2), rent_due_day int, deposit_amount numeric(10,2),deposit_status text,start_date date,
 payment_status text default 'Unpaid', payment_date date,paid_bill_month text);
create table public.payment_records(id uuid primary key, occupancy_id uuid references occupancies,
 tenant_id uuid, property_id uuid references properties,month text,amount numeric(10,2),due_day int,status text default 'unpaid',
 paid_at timestamptz,amount_collected numeric(10,2),partial_total numeric(14,2) not null default 0,installments jsonb not null default '[]',
 receipt_method text,receipt_reference varchar(100),payment_link text,payment_link_id text);
create function public.is_property_member(prop uuid) returns boolean language sql stable security definer as $$select exists(select from public.properties p join public.memberships m on m.organization_id=p.organization_id where p.id=prop and m.user_id=auth.uid())$$;
create function public.is_org_owner(org uuid) returns boolean language sql stable security definer as $$select exists(select from public.memberships m where m.organization_id=org and m.user_id=auth.uid() and m.role='owner')$$;
create function public.finance_allowed(company uuid,capability text) returns boolean language sql stable security definer as $$select exists(select from public.memberships m where m.organization_id=company and m.user_id=auth.uid() and (m.role='owner' or capability=any(m.rights)))$$;
create schema nivaops_review;
create table nivaops_review.money_allocations(company uuid,source_key text);
create table nivaops_review.period_events(seq bigint generated always as identity primary key,org uuid,ym text,closed boolean);
create table nivaops_review.reopened_changes(event_seq bigint references nivaops_review.period_events(seq),actor uuid,source_table text,action text,after_values jsonb);
grant select,update,delete on public.payment_records,public.occupancies to authenticated,service_role;
insert into properties values ('${prop}','${org}'),('${otherProp}','${otherOrg}');
insert into memberships(user_id,organization_id,role,rights) values
 ('${owner}','${org}','owner','{}'),('${staff}','${org}','manager','{collections}'),('${otherOwner}','${otherOrg}','owner','{}');
insert into occupancies(id,property_id,tenant_id,status,end_date,notice_end_date,extension_from,extension_no_food,extension_daily_rate,monthly_rent,rent_due_day,deposit_amount,deposit_status,start_date)
 values('${stay}','${prop}','${tenant}','active',null,'2027-01-12','2026-12-25',false,null,7500,25,500,'held','2026-10-25'),
 ('${otherStay}','${otherProp}','${otherTenant}','active',null,'2027-01-12','2026-12-25',false,null,7500,25,500,'held','2026-10-25'),
 ('${unlinkedStay}','${prop}','${unlinkedTenant}','active',null,null,null,false,null,7500,25,500,'held','2026-10-25');
insert into payment_records(id,occupancy_id,tenant_id,property_id,month,amount,due_day) values
 ('${bill}','${stay}','${tenant}','${prop}','2026-12',7500,25),
 ('${otherBill}','${otherStay}','${otherTenant}','${otherProp}','2026-12',7500,25),
 ('${unlinkedBill}','${unlinkedStay}','${unlinkedTenant}','${prop}','2026-12',7500,25);
`);
await exec(readFileSync(new URL('early-receipt.sql',import.meta.url),'utf8'));
const who=async(uid, role='authenticated')=>{await exec('reset role');await q("select set_config('fixture.uid',$1,false)",[uid||'']); if(role) await exec('set role '+role);};
const snapshot=async(ids=[bill])=>(await q('select public.stayb_extension_projection_snapshot($1::uuid[]) as value',[ids])).rows[0].value;
const write=async(request)=>(await q('select public.stayb_record_extension_early_receipt($1::jsonb) as value',[JSON.stringify(request)])).rows[0].value;
let tests=0; const test=async(name,fn)=>{await fn();tests++;console.log('PASS',name);};
await who(owner);const before=(await snapshot()).projections[0];
const req={billId:bill,stayId:stay,orgId:org,id:attempt,amount:400000,date:'2026-12-26',method:'upi',reference:'TEST-R1',reason:'Owner verified synthetic transfer',actualReceiptConfirmed:true,expectedRevision:before.revision,expectedReceived:0};
await test('canonical draft balances and verified ordinary bill set',async()=>{
 let x=await snapshot([bill,unlinkedBill]);assert.equal(x.projections.length,1);assert.equal(before.extensionGross,450000); assert.equal(before.renewalBalance,750000); assert.equal(before.depositHeld,50000); assert.equal(before.approvedCredit,0);assert.equal(before.signedBalance,null);
 const records=attachVerifiedProjection([{id:bill,occupancyId:stay},{id:unlinkedBill,occupancyId:unlinkedStay}],x);assert.equal(records[0].ordinaryActionAllowed,false);assert.equal(records[1].ordinaryActionAllowed,true);
});
await test('disabled rollout gate',async()=>{await assert.rejects(write(req),/not enabled/);});
await who(owner,null);await exec("update nivaops_review.extension_rollout_gate set receipt_enabled=true;");await who(owner);
await test('untrusted batch ids rejected and scope verified',async()=>{
 for(const ids of [[bill,bill],[bill,otherBill],[id(99)],[null]])await assert.rejects(snapshot(ids));
 await who(otherOwner);await assert.rejects(snapshot());await who(staff); assert.equal((await snapshot()).projections[0].received,0);
 await assert.rejects(write(req),/Owner access/);await who(owner);
});
await test('receipt date, mode, proof, amount and stale quote guard',async()=>{for(const change of [{date:'2027-01-01'},{actualReceiptConfirmed:false},{method:'other'},{amount:0},{amount:750001},{amount:400000.1},{expectedRevision:'stale'},{expectedReceived:1},{stayId:otherStay},{orgId:otherOrg}])await assert.rejects(write({...req,...change}));});
await test('closed cash month guard and ordinary reference guard',async()=>{
 await who(owner,null); await q("insert into nivaops_review.period_events(org,ym,closed) values ($1,'2026-12',true)",[org]);await who(owner);await assert.rejects(write(req),/closed/);
 await who(owner,null); await q("insert into nivaops_review.period_events(org,ym,closed) values ($1,'2026-12',false)",[org]);
 await q("update payment_records set status='paid',receipt_reference=' test- r1 ' where id=$1",[unlinkedBill]);
 await who(owner);await assert.rejects(write(req),/already recorded/);
 await who(owner,null);await q("update payment_records set status='unpaid',receipt_reference=null where id=$1",[unlinkedBill]);await who(owner);
});
await test('provider claim blocks receipt and on-notice link generation',async()=>{
 await assert.rejects(q('select public.stayb_claim_ordinary_payment_link($1,$2,750000)',[bill,id(100)]),/not eligible/);
 await who(owner,null);await q('insert into nivaops_review.extension_provider_claims(bill,id,org,actor) values($1,$2,$3,$4)',[bill,id(101),org,owner]);await who(owner);await assert.rejects(write(req),/changed/); await who(owner,null);await q('delete from nivaops_review.extension_provider_claims where bill=$1',[bill]); await who(owner);
});
let after;
await test('early receipt exact amount and deposit not applied; canonical attachment',async()=>{
 after=await write(req);assert.equal(after.received,400000);assert.equal(after.extensionBalance,50000);assert.equal(after.renewalBalance,350000);assert.equal(after.depositHeld,50000);assert.equal(after.approvedCredit,0);assert.equal(after.signedBalance,null);
 assert.equal(after.ordinaryActionAllowed,false);assert.notEqual(after.revision,before.revision);
 assert.deepEqual(attachVerifiedProjection([{id:bill,occupancyId:stay}],await snapshot()).map(r=>r.extensionProjection),[after]);
});
await test('exact replay idempotency and changed replay rejected',async()=>{assert.deepEqual(await write(req),after);await assert.rejects(write({...req,amount:400001}),/already used/);});
await test('receipt source key stable; bill and deposit original unchanged',async()=>{
 const r=(await q('select amount,status,paid_at,amount_collected,partial_total,installments from payment_records where id=$1',[bill])).rows[0];assert.equal(r.amount,'7500.00');assert.equal(r.status,'unpaid');assert.equal(r.paid_at,null);assert.equal(r.amount_collected,null);assert.equal(r.partial_total,'0.00');assert.deepEqual(r.installments,[]);
 const o=(await q('select deposit_amount,deposit_status,notice_end_date from occupancies where id=$1',[stay])).rows[0];assert.equal(o.deposit_amount,'500.00');assert.equal(o.deposit_status,'held');
 const sources=(await q("select public.stayb_extension_cash_audit($1,'2026-12-01','2026-12-31') as value",[org])).rows[0].value;
 assert.equal(sources.length,1);assert.equal(sources[0].source_key,'extension:'+attempt); assert.equal(sources[0].amount_paise,400000);
 await who(staff);await assert.rejects(q("select public.stayb_extension_cash_audit($1,'2026-12-01','2026-12-31')",[org]));await who(owner);
});
await test('ordinary direct paid/installment, provider, checkout and deposit writes blocked',async()=>{
 const current=(await snapshot()).projections[0];
 for(const sql of ["update payment_records set status='paid' where id=$1","update payment_records set amount=3500 where id=$1","update payment_records set payment_link_id='link' where id=$1","delete from payment_records where id=$1"])await assert.rejects(q(sql,[bill]),/frozen/);
 for(const sql of ["update occupancies set status='ended' where id=$1","update occupancies set notice_end_date=null where id=$1","update occupancies set deposit_status='adjusted' where id=$1","update occupancies set extension_from='2026-12-26' where id=$1","delete from occupancies where id=$1"])await assert.rejects(q(sql,[stay]),/settlement review/);
 await assert.rejects(q("update payment_records set status='paid',receipt_reference='test-r1' where id=$1",[unlinkedBill]),/extension receipt/);
 await assert.rejects(q("update payment_records set installments='[{\"reference\":\" TeSt-R1 \"}]'::jsonb where id=$1",[unlinkedBill]),/extension receipt/);
 await assert.rejects(q('select public.stayb_claim_ordinary_payment_link($1,$2,750000)',[bill,id(102)]),/not eligible/);
 assert.deepEqual((await snapshot()).projections[0],current);
});
await test('provider claim ordinary bill exactly once',async()=>{
 assert.deepEqual((await q('select public.stayb_claim_ordinary_payment_link($1,$2,750000) as v',[unlinkedBill,id(103)])).rows[0].v,{id:id(103),created:true});
 assert.deepEqual((await q('select public.stayb_claim_ordinary_payment_link($1,$2,750000) as v',[unlinkedBill,id(104)])).rows[0].v,{id:id(103),created:false});await assert.rejects(q("update payment_records set status='paid' where id=$1",[unlinkedBill]),/Provider outcome pending/);
});
await test('later cycle generated row cannot create second collection',async()=>{
 await who(owner,null);const jan=id(105);await q("insert into payment_records(id,occupancy_id,tenant_id,property_id,month,amount,due_day) values($1,$2,$3,$4,'2027-01',7500,25)",[jan,stay,tenant,prop]);
 await who(owner);const batch=await snapshot([bill,jan]);
 const secondary=batch.projections.find(p=>p.billId===jan);assert.equal(secondary.holdReason,'linked_prior_extension');assert.equal(secondary.linkedBillId,bill);assert.equal(secondary.received,0);assert.equal(secondary.signedBalance,null);assert.equal(secondary.depositHeld,0);
 const attached=attachVerifiedProjection([{id:bill,occupancyId:stay},{id:jan,occupancyId:stay}],batch);assert.equal(attached[1].ordinaryActionAllowed,false);assert.equal(attached[0].extensionProjection.received,400000);
 await assert.rejects(write({...req,id:id(106),billId:jan,expectedRevision:secondary.revision,expectedReceived:0}),/changed/);
 await assert.rejects(q("update payment_records set status='paid' where id=$1",[jan]),/frozen/);
});
await who(owner,null);let n=(await q("select count(*)::int as n from nivaops_review.extension_early_receipts")).rows[0].n;assert.equal(n,1);
await test('receipt correction is immutable, same-source and cannot erase real refund or allocated cash',async()=>{
 const correct=async r=>(await q('select public.stayb_correct_extension_receipt($1::jsonb) value',[JSON.stringify(r)])).rows[0].value;
 const history=async()=>(await q('select public.stayb_extension_receipt_history($1) value',[bill])).rows[0].value;
 await who(owner);const p=(await snapshot()).projections[0];
 const amend={billId:bill,stayId:stay,orgId:org,receiptId:attempt,id:id(120),amount:390000,date:'2026-12-26',method:'upi',reference:'TEST-R1',reason:'Synthetic entry correction, not a refund',incorrectEntryConfirmed:true,expectedRevision:p.revision,expectedAmount:400000};
 await who(staff);await assert.rejects(history(),/Owner access/);await assert.rejects(correct(amend),/Owner access/);
 await who(owner);for(const change of [{amount:750001},{amount:0},{incorrectEntryConfirmed:false},{expectedAmount:390000},{expectedRevision:'stale'},{date:'2027-01-01'}])await assert.rejects(correct({...amend,...change}));
 await who(owner,null);await q('insert into nivaops_review.money_allocations values($1,$2)',[org,'extension:'+attempt]);await who(owner);await assert.rejects(correct(amend),/Allocated receipt/);
 await who(owner,null);await q('delete from nivaops_review.money_allocations');await q("insert into nivaops_review.period_events(org,ym,closed) values($1,'2026-12',true)",[org]);await who(owner);await assert.rejects(correct(amend),/closed/);
 await who(owner,null);await q("insert into nivaops_review.period_events(org,ym,closed) values($1,'2026-12',false)",[org]);await who(owner);
 const corrected=await correct(amend);assert.equal(corrected.received,390000);assert.notEqual(corrected.revision,p.revision);
 assert.deepEqual(await correct(amend),corrected);await assert.rejects(correct({...amend,amount:390001}),/already used/);
 const restored=await correct({...amend,id:id(121),amount:400000,expectedAmount:390000,expectedRevision:corrected.revision});
 assert.equal(restored.received,400000);assert.notEqual(restored.revision,p.revision);
 const audit=await history();assert.equal(audit.length,1);assert.equal(audit[0].history.length,2);assert.equal(audit[0].history[0].amount,390000);
 const cash=(await q("select public.stayb_extension_cash_audit($1,'2026-12-01','2026-12-31') value",[org])).rows[0].value;
 assert.equal(cash.length,1);assert.equal(cash[0].source_key,'extension:'+attempt);assert.equal(cash[0].amount_paise,400000);
 await who(owner,null);assert.equal((await q('select amount from nivaops_review.extension_early_receipts where id=$1',[attempt])).rows[0].amount,400000);
 await who(owner);
});
await test('owner settlement decisions use the verified receipt once',async()=>{
 const decide=async request=>(await q('select public.stayb_decide_extension($1::jsonb) value',[request])).rows[0].value;
 await who(owner);
 const p=(await snapshot()).projections[0];
 const decision={billId:bill,confirmed:true,reason:'Synthetic notice',revision:p.revision,credit:50000,outcome:'extension',balance:0};
 await who(staff);
 await assert.rejects(decide(decision),/Owner access/);
 await who(owner);
 await assert.rejects(decide({...decision,balance:400000}),/updated balance/);
 await assert.rejects(decide({...decision,credit:100000}),/deposit/);
 await who(owner,null);
 await q("insert into nivaops_review.period_events(org,ym,closed) select org,bill_month,true from nivaops_review.extension_early_agreements where bill=$1",[bill]);
 await who(owner);await assert.rejects(decide(decision),/month is closed/);
 await who(owner,null);await q("insert into nivaops_review.period_events(org,ym,closed) select org,bill_month,false from nivaops_review.extension_early_agreements where bill=$1",[bill]);
 await who(owner);
 await exec('begin');
 const renewal=await decide({...decision,outcome:'renewal',credit:0,balance:350000});
 assert.equal(renewal.due,350000);
 await exec('rollback');
 const result=await decide(decision);
 assert.equal(result.due,0);assert.equal(result.received,400000);assert.equal(result.approvedCredit,50000);
 assert.deepEqual(await decide(decision),result);
 await assert.rejects(decide({...decision,credit:0}),/already decided/);
 await assert.rejects(write({...req,id:id(122),amount:100,expectedRevision:result.revision,expectedReceived:400000}),/changed/);
 const snap=await snapshot();
 assert.equal(attachVerifiedProjection([{id:bill,occupancyId:stay}],snap)[0].extensionProjection.signedBalance,0);
});
await test('actual verified refund reduces net receipts once without altering deposit or ordinary bill',async()=>{
 const refund=async request=>(await q('select public.stayb_record_extension_refund($1::jsonb) value',[JSON.stringify(request)])).rows[0].value;
 await who(otherOwner);
 let p=(await snapshot([otherBill])).projections[0];
 p=await write({...req,billId:otherBill,stayId:otherStay,orgId:otherOrg,id:id(130),amount:450000,reference:'REFUND-SYNTH-IN',expectedReceived:0,expectedRevision:p.revision});
 await assert.rejects(refund({billId:otherBill,stayId:otherStay,orgId:otherOrg,id:id(131),amount:50000,date:'2026-12-28',method:'upi',reference:'REFUND-SYNTH-OUT',reason:'Fixture',actualRefundConfirmed:true,expectedRevision:p.revision,expectedRefund:50000}),/confirmed decision/);
 p=(await q('select public.stayb_decide_extension($1::jsonb) value',[JSON.stringify({billId:otherBill,confirmed:true,reason:'Synthetic extension overpayment',revision:p.revision,credit:50000,outcome:'extension',balance:-50000})])).rows[0].value;
 assert.equal(p.refund,50000);assert.equal(p.grossReceived,450000);assert.equal(p.refunded,0);
 const out={billId:otherBill,stayId:otherStay,orgId:otherOrg,id:id(131),amount:50000,date:'2026-12-28',method:'upi',reference:'REFUND-SYNTH-OUT',reason:'Actual transfer verified in fixture',actualRefundConfirmed:true,expectedRevision:p.revision,expectedRefund:50000};
 for(const bad of [{amount:50001},{amount:0},{actualRefundConfirmed:false},{expectedRevision:'stale'},{expectedRefund:49999},{date:'2026-12-25'},{date:'2027-01-01'},{reference:''},{reference:'REFUND-SYNTH-IN'}])await assert.rejects(refund({...out,...bad}));
 await who(owner);await assert.rejects(refund(out),/Owner access/);
 await who(otherOwner,null);await q("insert into nivaops_review.period_events(org,ym,closed) values ($1,'2026-12',true)",[otherOrg]);await who(otherOwner);await assert.rejects(refund(out),/closed/);
 await who(otherOwner,null);await q("insert into nivaops_review.period_events(org,ym,closed) values ($1,'2026-12',false)",[otherOrg]);await who(otherOwner);
 const part=await refund({...out,amount:20000});
 assert.equal(part.refund,30000);assert.equal(part.received,430000);assert.equal(part.refunded,20000);
 await assert.rejects(refund(out),/already used/);
 assert.deepEqual(await refund({...out,amount:20000}),part);
 await assert.rejects(refund({...out,id:id(132),amount:30000,expectedRevision:part.revision,expectedRefund:30000}),/already recorded/);
 const rest={...out,id:id(132),amount:30000,reference:'REFUND-SYNTH-OUT-2',expectedRevision:part.revision,expectedRefund:30000};
 const done=await refund(rest);assert.equal(done.refund,0);assert.equal(done.signedBalance,0);assert.equal(done.received,400000);assert.equal(done.grossReceived,450000);assert.equal(done.refunded,50000);
 assert.deepEqual(await refund(rest),done);
 await assert.rejects(refund({...rest,id:id(133),expectedRevision:done.revision,expectedRefund:0}));
 const cash=(await q("select public.stayb_extension_cash_audit($1,'2026-12-01','2026-12-31') value",[otherOrg])).rows[0].value;
 assert.equal(cash.length,3);assert.equal(cash.reduce((a,r)=>a+r.amount_paise,0),400000);assert.equal(cash.filter(r=>r.source_key.startsWith('extension-refund:')).length,2);
 await who(otherOwner,null);
 const b=(await q('select status,amount,amount_collected from payment_records where id=$1',[otherBill])).rows[0];assert.equal(b.status,'unpaid');assert.equal(b.amount,'7500.00');assert.equal(b.amount_collected,null);
 const o=(await q('select deposit_status,notice_end_date from occupancies where id=$1',[otherStay])).rows[0];assert.equal(o.deposit_status,'held');assert.ok(o.notice_end_date);
 await who(owner);
});
await test('Finance period distinguishes provisional cash, finalized earned rent, held deposit and actual refund',async()=>{
 await who(owner,null);
 await exec(`
   alter table public.properties add column name text, add column is_demo boolean default false;
   alter table public.payment_records add column deduction_reason text;
   create table public.tenants(id uuid,name text);
   alter table public.occupancies add column admission_fee numeric default 0, add column booking_advance numeric default 0,
      add column deposit_pre_accounted boolean default false, add column checkout_summary jsonb,add column deposit_settled_at timestamptz;
   alter table nivaops_review.period_events add column snapshot jsonb,add column reason text,add column actor uuid,add column event_at timestamptz default now();
   create table public.stayb_food(stay uuid,included boolean);
   create table nivaops_review.reconciliation(action text,source_id uuid);
   create table public.bookings(id uuid,property_id uuid,advance_history jsonb,status text,cancelled_on date,advance_amount numeric,refund_due numeric,refund_expense_id uuid);
   create table public.income_records(property_id uuid,organization_id uuid,date date,amount numeric,reversed_at timestamptz);
   create table nivaops_review.money_movements(company uuid,kind text,amount numeric,principal numeric,interest numeric,day date,reversed_at timestamptz);
   create table nivaops_review.opening_costs(id uuid,service_period text,organization_id uuid);
   create table public.expenses(id uuid,property_id uuid,is_shared boolean,category text,description text,amount numeric,expense_date date,is_scheduled_payment boolean,organization_id uuid,reversed_at timestamptz);
   create function public.is_org_owner_or_manager(org uuid) returns boolean language sql stable security definer as $$select public.is_org_owner(org)$$;
   create function nivaops_review.service_costs(company uuid,a date) returns jsonb language sql stable as $$select '[]'::jsonb$$;
 `);
 await exec(readFileSync(new URL('finance-period-extension.sql',import.meta.url),'utf8'));
 await who(otherOwner);
 const report=async()=>(await q("select public.finance_period($1,'2026-12') value",[otherOrg])).rows[0].value;
 let f=await report();
 assert.equal(f.properties.length,1);
 assert.equal(f.properties[0].gross,4500);
 assert.equal(f.properties[0].deductions,0);
 assert.equal(f.properties[0].outstanding,0);
 assert.equal(f.properties[0].extensionReviewCount,0);
 assert.equal(f.cash.filter(x=>x.kind==='receipts').reduce((a,r)=>a+r.value,0),4500);
 assert.equal(f.cash.filter(x=>x.kind==='extension_refund').reduce((a,r)=>a+r.value,0),-500);
 assert.equal(f.cash.reduce((a,r)=>a+r.value,0),4000);
 const detail=(await q("select public.stayb_property_rent_cash($1,'2026-12') value",[otherProp])).rows[0].value;
 assert.equal(detail.length,3);assert.equal(detail.reduce((a,r)=>a+r.amountCollected,0),4000);
 assert.equal(detail.filter(r=>r.kind==='extension_refund').length,2);assert.equal(detail.filter(r=>r.kind==='extension_receipt').length,1);
 await assert.rejects(q("select public.stayb_property_rent_cash($1,'2026-12') value",[prop]),/access required/);
 const pStay=id(140),pBill=id(141),pTenant=id(142);
 await who(otherOwner,null);
 await q("insert into occupancies(id,property_id,tenant_id,status,start_date,notice_end_date,extension_from,monthly_rent,rent_due_day,deposit_amount,deposit_status) values($1,$2,$3,'active','2026-10-25','2027-01-12','2026-12-25',7500,25,500,'held')",[pStay,otherProp,pTenant]);
 await q("insert into payment_records(id,occupancy_id,tenant_id,property_id,month,amount,due_day) values($1,$2,$3,$4,'2026-12',7500,25)",[pBill,pStay,pTenant,otherProp]);
 await who(otherOwner);
 const quote=(await snapshot([pBill])).projections[0];
 await write({...req,billId:pBill,stayId:pStay,orgId:otherOrg,id:id(143),reference:'PROVISIONAL-2',expectedReceived:0,expectedRevision:quote.revision});
 f=await report();
 assert.equal(f.properties[0].gross,4500);
 assert.equal(f.properties[0].extensionReviewCount,1);
 assert.equal(f.properties[0].extensionUnallocatedReceipts,4000);
 assert.equal(f.cash.reduce((a,r)=>a+r.value,0),8000);
 await who(owner);
 await assert.rejects(report(),/access required/);
});
await test('Exact current checkout function and renewal posting preserve one receipt ledger, actual checkout and incoming booking',async()=>{
 await who(otherOwner,null);
 await exec(`
 alter table public.occupancies add column bed_id uuid,add column notice_deposit_action text;
 alter table public.payment_records add unique(occupancy_id,month);
 alter table public.tenants add column status text;
 alter table public.bookings add column bed_id uuid,add column expected_join_date date;
 alter table public.expenses add column refund_stay uuid,add column payment_method text,add column payment_reference text;
 create table public.beds(id uuid primary key,status text);
 `);
 const migration=readFileSync(new URL('../../supabase/migrations/20261225042905_stayb_atomic_checkout_renewal_settlement.sql',import.meta.url),'utf8');
 const start=migration.indexOf('CREATE OR REPLACE FUNCTION public.checkout_stay');
 const end=migration.indexOf('end $function$',start)+'end $function$'.length;
 await exec(migration.slice(start,end)+';');
 const xStay=id(150),xBill=id(151),xTenant=id(152),xBed=id(153);
 await q("insert into beds values($1,'occupied')",[xBed]);
 await q("insert into tenants values($1,'Fixture checkout','active')",[xTenant]);
 await q("insert into occupancies(id,property_id,tenant_id,status,start_date,notice_end_date,extension_from,monthly_rent,rent_due_day,deposit_amount,deposit_status,bed_id) values($1,$2,$3,'active','2026-10-10','2026-12-31','2026-12-10',7500,10,500,'held',$4)",[xStay,otherProp,xTenant,xBed]);
 await q("insert into payment_records(id,occupancy_id,tenant_id,property_id,month,amount,due_day) values($1,$2,$3,$4,'2026-12',7500,10)",[xBill,xStay,xTenant,otherProp]);
 await who(otherOwner);
 let x=(await snapshot([xBill])).projections[0];
 x=await write({...req,billId:xBill,stayId:xStay,orgId:otherOrg,id:id(154),amount:400000,reference:'CHECKOUT-ACTUAL-FIXTURE',expectedRevision:x.revision,expectedReceived:0});
 x=(await q('select public.stayb_decide_extension($1::jsonb) value',[JSON.stringify({billId:xBill,outcome:'extension',credit:50000,balance:75000,revision:x.revision,confirmed:true,reason:'Synthetic actual checkout'})])).rows[0].value;
 const change={billId:xBill,stayId:xStay,orgId:otherOrg,id:id(158),departure:'2026-12-28',expectedRevision:x.revision,expectedGross:450000,credit:50000,physicalDepartureConfirmed:true,confirmRevisedDecision:true,reason:'Fixture early physical departure'};
 const revise=async req=>(await q('select public.stayb_revise_extension_departure($1::jsonb) value',[JSON.stringify(req)])).rows[0].value;
 for(const invalid of [{physicalDepartureConfirmed:false},{expectedGross:400000},{credit:50001},{departure:'2026-12-29'},{confirmRevisedDecision:false}])await assert.rejects(revise({...change,...invalid}));
 x=await revise(change);assert.equal(x.extensionGross,450000);assert.equal(x.received,400000);assert.equal(x.signedBalance,0);assert.equal(x.posted,false);
 assert.deepEqual(await revise(change),x);
 await q('select public.stayb_post_extension($1,$2,true)',[xBill,x.revision]);
 await q('select public.stayb_post_extension($1,$2,true)',[xBill,x.revision]);
 x=(await snapshot([xBill])).projections[0];assert.equal(x.posted,true);
 const cash=(await q("select public.stayb_property_rent_cash($1,'2026-12') value",[otherProp])).rows[0].value;
 assert.equal(cash.filter(r=>r.id==='extension:'+id(154)).length,1);
 assert.equal(cash.some(r=>r.id===xBill),false);
 await who(otherOwner,null);
 const ended=(await q('select status,deposit_status,end_date from occupancies where id=$1',[xStay])).rows[0];
 assert.equal(ended.status,'ended');assert.equal(ended.deposit_status,'adjusted');
 assert.equal((await q('select status from beds where id=$1',[xBed])).rows[0].status,'available');
 const pStay=id(140),pBill=id(141),pBed=id(155),reservation=id(156);
 await q("insert into beds values($1,'occupied')",[pBed]);
 await q("update occupancies set bed_id=$1 where id=$2",[pBed,pStay]);
 await q("insert into bookings(id,property_id,status,bed_id,expected_join_date,advance_history) values($1,$2,'pending',$3,'2027-01-12','[]')",[reservation,otherProp,pBed]);
 await who(otherOwner);
 let r=(await snapshot([pBill])).projections[0];
 r=(await q('select public.stayb_decide_extension($1::jsonb) value',[JSON.stringify({billId:pBill,outcome:'renewal',credit:0,balance:350000,revision:r.revision,confirmed:true,reason:'Synthetic renewal'})])).rows[0].value;
 r=await write({...req,billId:pBill,stayId:pStay,orgId:otherOrg,id:id(157),amount:350000,reference:'RENEWAL-ACTUAL-FIXTURE',expectedRevision:r.revision,expectedReceived:400000});
 await assert.rejects(q('select public.stayb_post_extension($1,$2,true)',[pBill,r.revision]),/Incoming bed booking/);
 await who(otherOwner,null);
 assert.equal((await q('select status from bookings where id=$1',[reservation])).rows[0].status,'pending');
 await q("update bookings set status='cancelled' where id=$1",[reservation]);
 await who(otherOwner);
 await q('select public.stayb_post_extension($1,$2,true)',[pBill,r.revision]);
 await who(otherOwner,null);
 const renewed=(await q('select status,deposit_status,payment_status,notice_end_date,paid_bill_month,payment_date from occupancies where id=$1',[pStay])).rows[0];
 assert.equal(renewed.status,'active');assert.equal(renewed.deposit_status,'held');assert.equal(renewed.payment_status,'Paid');assert.equal(renewed.notice_end_date,null);assert.equal(renewed.paid_bill_month,'2026-12');assert.ok(renewed.payment_date.toISOString().startsWith('2026-12-26'));
 await who(otherOwner);const detail=(await q("select public.stayb_property_rent_cash($1,'2026-12') value",[otherProp])).rows[0].value;
 assert.equal(detail.some(r=>r.id===pBill),false);assert.equal(detail.filter(r=>r.id==='extension:'+id(143)||r.id==='extension:'+id(157)).reduce((a,r)=>a+r.amountCollected,0),7500);
});
console.log(tests+' synthetic suites passed; isolated fixture only. No external calls or live migration.');
await db.close();
