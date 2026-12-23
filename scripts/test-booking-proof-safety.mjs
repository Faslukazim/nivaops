import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite');
const db=new PGlite();
try {
await db.exec(`create role anon; create role authenticated;
create table properties(id uuid primary key,organization_id uuid,status text);
create table rooms(id uuid primary key,property_id uuid,status text);
create table beds(id uuid primary key,room_id uuid,status text);
create table occupancies(bed_id uuid,property_id uuid,status text,notice_end_date date);
create table bookings(id uuid primary key,organization_id uuid,property_id uuid,room_id uuid,bed_id uuid,name text,phone text,expected_join_date date,advance_amount numeric,status text,move_in_terms jsonb,correction_reason text);
create unique index single_pending on bookings(bed_id) where status='pending';`);
await db.exec(readFileSync('supabase/migrations/20261218000300_notice_reservations.sql','utf8'));
const [p,r,b,x,y,z]=Array.from({length:6},()=>crypto.randomUUID());
await db.exec(`insert into properties values('${p}','d58a3cb8-9b68-4947-b743-0da9f0e27a41','active');
 insert into rooms values('${r}','${p}','active');
 insert into beds values('${b}','${r}','occupied'),('${z}','${r}','available');
 insert into occupancies values('${b}','${p}','active',null);`);
await db.exec(`
create schema auth;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function is_org_owner_or_manager(uuid) returns boolean language sql as 'select current_setting(''test.role'',true)=''manager''';
create function stay_phone_key(text) returns text language sql as 'select $1';
create table expenses(id uuid primary key default gen_random_uuid(),organization_id uuid,property_id uuid,category text,amount numeric,description text,expense_date date,payment_method text,payment_reference text,is_shared boolean);
alter table bookings add column advance_history jsonb,add column advance_receipt jsonb;
CREATE OR REPLACE FUNCTION public.save_booking_receipt(p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date, p_name text, p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer, p_expected numeric, p_payment numeric, p_method text, p_reference text, p_accept boolean)
 RETURNS bookings
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare saved public.bookings;
begin
  perform set_config('nivaops.receipt',jsonb_build_object('method',p_method,'reference',p_reference,'accepted',p_accept)::text,true);
  saved:=public.save_booking_with_advance(p_id,p_original_bed,p_room,p_bed,p_join,p_name,p_phone,
    p_rent,p_fee,p_deposit,p_due,p_expected,p_payment);
  perform set_config('nivaops.receipt','',true);
  return saved;
end $function$
;
CREATE OR REPLACE FUNCTION public.track_booking_advance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare previous numeric:=0; meta jsonb;
begin
  meta:=coalesce(new.advance_receipt,nullif(current_setting('nivaops.receipt',true),'')::jsonb);
  new.advance_receipt:=null;
  if meta is not null and (coalesce(meta->>'method','') not in ('UPI','Cash','Bank transfer','Other')
     or length(meta->>'reference')>100) then raise exception 'Invalid payment details.'; end if;
  if tg_op='UPDATE' then
    previous:=coalesce(old.advance_amount,0);
    if current_user='postgres' and new.advance_amount is not distinct from old.advance_amount then
      return new;
    end if;
    new.advance_history:=old.advance_history;
    if old.status<>'pending' and previous<>coalesce(new.advance_amount,0) then
      raise exception 'Booking is closed.';
    end if;
  else
    new.advance_history:='[]';
  end if;
  if coalesce(new.advance_amount,0)<previous then raise exception 'Cannot reduce an advance.'; end if;
  if new.advance_amount>previous then
    new.advance_history:=new.advance_history || jsonb_build_array(jsonb_build_object(
      'accepted',coalesce((meta->>'accepted')::boolean,false),'method',meta->>'method','reference',nullif(trim(meta->>'reference'),''),'recorded_at',now(),'amount',new.advance_amount-previous));
  end if;
  return new;
end $function$
;
create trigger track_booking_advance before insert or update on bookings for each row execute function track_booking_advance();
`);
const sql=readFileSync('supabase/migrations/20261221170000_booking_workflow.sql','utf8');
await db.exec(sql.split('select cron.schedule')[0]);

const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
await db.exec(`
create table stayb_requests(id uuid primary key,closed boolean not null default false,property_id uuid,details jsonb);
create table stayb_followups(id uuid primary key default gen_random_uuid(),organization_id uuid not null,source text,source_request_id uuid,kind text,contact_name text,phone text,occupancy_id uuid,room_label text,room_type text,beds integer,split_rooms boolean,property_id uuid,target_date date,follow_on date,status text default 'waiting',created_at timestamptz default now(),linked_booking_id uuid);
create unique index linked_booking on stayb_followups(linked_booking_id) where linked_booking_id is not null;
create unique index open_enquiry on stayb_followups(organization_id,phone,target_date) where kind='enquiry' and status in('waiting','offered');
create unique index website_source on stayb_followups(source_request_id) where source_request_id is not null and status in('waiting','offered');
`);
await db.exec(readFileSync('supabase/migrations/20261223072103_stayb_booking_proof_safety.sql','utf8'));
await db.exec("create trigger stayb_link_enquiry_booking after insert or update of status on public.bookings for each row execute function public.stayb_link_enquiry_booking()");
const payload={action:'save',id:x,room:r,bed:z,name:'Sample',phone:'919876543210',joining:new Date(Date.now()+3*86400000).toISOString().slice(0,10),rent:7500,fee:500,deposit:500,due:12,expected:0,payment:4250,reason:'verification',method:'UPI',reference:'fixture-proof',accepted:false,details:{}};
const run=async args=>(await db.query('select * from manage_reservation($1)',[args])).rows[0];
const row=async id=>(await db.query('select * from bookings where id=$1',[id])).rows[0];
const bedStatus=async()=>(await db.query('select status from beds where id=$1',[z])).rows[0].status;
async function lead(id,phone='919876543210',sourceId=null,target=payload.joining){
 await db.query("insert into stayb_followups(id,organization_id,source,source_request_id,kind,contact_name,phone,room_type,beds,split_rooms,property_id,target_date,follow_on,status) values($1,$2,$3,$4,'enquiry','Sample',$5,'nonac',1,false,$6,$7,$7,'waiting')",[id,org,sourceId?'website':'whatsapp',sourceId,phone,p,target]);
}
const proof=await run({...payload,submit:true});
assert(proof.hold_until && Number(proof.advance_amount)===0);
assert.equal(proof.payment_submission.amount,4250);
await db.exec("set test.role='manager'; select set_config('nivaops.booking_options','{\"reason\":\"synthetic clock\" ,\"details\":{}}',false)");
await db.query("update bookings set expected_join_date=(now() at time zone 'Asia/Kolkata')::date-1, hold_until=now()-interval '2 minutes' where id=$1",[x]);
await db.exec("select expire_stay_holds()");
const late=await row(x);
assert.equal(late.status,'pending');assert.equal(+late.advance_amount,0);assert.equal(late.payment_submission.amount,4250);assert.equal(await bedStatus(),'reserved');
const actualJoin=new Date(late.expected_join_date).toISOString().slice(0,10);
const review={...payload,original:z,joining:actualJoin,history:late.booking_log,submissionAt:late.payment_submission.at,verified:true};
await assert.rejects(run({...review,submissionAt:'stale'}),/exact current submitted/);
await assert.rejects(run({...review,payment:4000}),/exact current submitted/);
await assert.rejects(run({...review,rent:8000}),/stored payment first/);
await db.exec("set test.role='staff'");
await assert.rejects(run(review),/exact current submitted/);
await db.exec("set test.role='manager'");
await assert.rejects(db.query("update bookings set status='cancelled' where id=$1",[x]),/Review or reject/);
const saved=await run(review);
assert.equal(+saved.advance_amount,4250);assert.equal(saved.hold_until,null);assert.equal(saved.payment_submission,null);
assert.equal(new Date(saved.expected_join_date).toISOString().slice(0,10),actualJoin);
assert.equal(saved.advance_history.length,1);assert.equal(saved.advance_history[0].reference,'fixture-proof');
await assert.rejects(run(review),/Booking changed|already reviewed/);
await db.exec("select expire_stay_holds()");
assert.equal(await bedStatus(),'reserved');assert.equal((await row(x)).advance_history.length,1);
await run({action:'cancel',id:x,bed:z,expected:4250,payment:3000,reason:'Test'});
await run({action:'refund',id:x,method:'UPI'});await assert.rejects(run({action:'refund',id:x,method:'UPI'}));
assert.equal((await db.query('select amount from expenses')).rows.length,1);
const source=crypto.randomUUID();await db.query("insert into stayb_requests(id,property_id,details) values($1,$2,'{}')",[source,'ab8a2c26-c6fd-436d-8c10-6fa3a826743c']);
await lead(y,'919876543210',source);
await db.exec("set test.role='staff'");
const rejectedProof=await run({...payload,id:y,submit:true});
assert.equal((await db.query('select status from stayb_followups where id=$1',[y])).rows[0].status,'booked');
await db.exec("set test.role='manager'");
await db.query("update bookings set hold_until=now()-interval '2 minutes' where id=$1",[y]);
await db.exec("select expire_stay_holds()");
assert.equal((await row(y)).status,'pending');
await assert.rejects(run({action:'reject',id:y,submissionAt:'stale'}));
await run({action:'reject',id:y,submissionAt:rejectedProof.payment_submission.at});
const rejected=await row(y);assert.equal(+rejected.advance_amount,0);assert.equal(rejected.payment_submission,null);assert.deepEqual(rejected.advance_history,[]);
await db.exec("select expire_stay_holds();select expire_stay_holds()");
assert.equal((await row(y)).status,'cancelled');assert.equal(await bedStatus(),'available');
const history=(await db.query('select * from stayb_followups where id=$1',[y])).rows[0];
const replacement=(await db.query("select * from stayb_followups where source_request_id=$1 and status='waiting'",[source])).rows;
assert.equal(history.status,'closed');assert.equal(history.linked_booking_id,y);
assert.equal(replacement.length,1);assert.notEqual(replacement[0].id,y);assert.equal(replacement[0].linked_booking_id,null);
assert.equal(new Date(replacement[0].target_date).toISOString().slice(0,10),payload.joining);
assert.equal(new Date(replacement[0].follow_on).toISOString().slice(0,10),(await db.query("select to_char(now() at time zone 'Asia/Kolkata','YYYY-MM-DD') d")).rows[0].d);
const newId=replacement[0].id;
await run({...payload,id:newId,payment:0});
await run({action:'cancel',id:newId,bed:z,expected:0,payment:0,reason:'Explicit cancel'});
assert.equal((await db.query("select count(*) n from stayb_followups where source_request_id=$1 and status in('waiting','offered')",[source])).rows[0].n,0);
assert.equal(await bedStatus(),'available');
const unpaidId=crypto.randomUUID();await lead(unpaidId);await run({...payload,id:unpaidId,payment:0});
await db.query("update bookings set hold_until=now()-interval '2 minutes' where id=$1",[unpaidId]);
await db.exec("select expire_stay_holds()");
assert.equal((await row(unpaidId)).status,'cancelled');assert.equal(await bedStatus(),'available');
assert.equal((await db.query("select count(*) n from stayb_followups where phone=$1 and status='waiting'",[payload.phone])).rows[0].n,1);

const source2=crypto.randomUUID(), existingOpen=crypto.randomUUID(), expiringLead=crypto.randomUUID(), phone2='919876543211';
await lead(expiringLead,phone2,source2);
await run({...payload,id:expiringLead,phone:phone2,payment:0});
await lead(existingOpen,phone2,source2);
await db.query("update bookings set hold_until=now()-interval '2 minutes' where id=$1",[expiringLead]);
await db.exec("select expire_stay_holds()");
const duplicateRows=(await db.query("select id from stayb_followups where source_request_id=$1 and status in('waiting','offered')",[source2])).rows;
assert.equal(duplicateRows.length,1);assert.equal(duplicateRows[0].id,existingOpen);
assert.equal((await db.query("select status from stayb_followups where id=$1",[expiringLead])).rows[0].status,'closed');
assert.equal(await bedStatus(),'available');

const lowId=crypto.randomUUID();
await db.exec("set test.role='staff'");
const low=await run({...payload,id:lowId,phone:'919876543212',payment:3000,submit:true});
await db.exec("set test.role='manager'");
await db.query("update bookings set hold_until=now()-interval '2 minutes' where id=$1",[lowId]);
const lowReview={...payload,id:lowId,phone:'919876543212',payment:3000,original:z,history:low.booking_log,submissionAt:low.payment_submission.at,verified:true};
await assert.rejects(run(lowReview),/reduced advance/);
const duplicateClicks=await Promise.allSettled([run({...lowReview,accepted:true}),run({...lowReview,accepted:true})]);
assert.equal(duplicateClicks.filter(x=>x.status==='fulfilled').length,1);assert.equal((await row(lowId)).advance_history.length,1);assert.equal(+(await row(lowId)).advance_amount,3000);
console.log('PASS: proof retained after expiry, historical arrival review, role and stale/amount/terms guards, cancel block, one verified receipt, reject and expire, linked enquiry requeue and manual cancellation, open-source dedupe, reduced advance approval and duplicate clicks.');
} catch(e){console.error(e.message,e.where,e.position,e.detail,e.stack);process.exitCode=1;}finally{await db.close();}
