import assert from 'node:assert/strict'
import fs from 'node:fs'
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite')
const db=new PGlite()
const uid=n=>'f1650000-0000-4000-8000-'+String(n).padStart(12,'0')
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',other=uid(900),prop=uid(101),foreign=uid(102)
const owner=uid(1),manager=uid(2),staff=uid(3)
try{
await db.exec(`create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
create table public.memberships(user_id uuid,organization_id uuid,role text);
create function public.is_org_owner_or_manager(org uuid) returns boolean language sql stable as $$select exists(select from public.memberships where user_id=auth.uid() and organization_id=org and role in('owner','manager'))$$;
CREATE OR REPLACE FUNCTION public.stay_phone_key(raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select case when left(ltrim(raw),1)<>'+' and digits ~ '^[0-9]{10}$' then '91' || digits
              when digits like '00%' then substr(digits,3)
              else digits end
  from (select regexp_replace(raw,'[^0-9]','','g') digits) normalized;
$function$;
create table public.properties(id uuid primary key,organization_id uuid,name text,status text,is_demo boolean);
create table public.rooms(id uuid primary key,property_id uuid,room_number text,status text);
create table public.beds(id uuid primary key,room_id uuid,bed_number text,status text);
create table public.tenants(id uuid primary key,organization_id uuid,property_id uuid,name text,phone text,status text,id_photo_url text);
create table public.occupancies(id uuid primary key,tenant_id uuid references public.tenants(id),property_id uuid,room_id uuid,bed_id uuid,start_date date,end_date date,status text,monthly_rent numeric);
create table public.stayb_monthly_admissions(id uuid primary key,full_name text,phone text,emergency_name text,emergency_phone text,submitted_at timestamptz,intake jsonb,file_id text);
alter table public.stayb_monthly_admissions enable row level security;
revoke all on public.stayb_monthly_admissions from public,anon,authenticated;
grant select(id,full_name,phone,emergency_name,emergency_phone,submitted_at,intake) on public.stayb_monthly_admissions to authenticated;
create policy monthly_read on public.stayb_monthly_admissions for select to authenticated using(submitted_at is not null and public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41'));
create table public.stayb_followups(id uuid,organization_id uuid,status text);
create table public.stayb_requests(id uuid,closed boolean,details jsonb,property_id uuid);
create table public.payment_records(id uuid,stay uuid,amount numeric,status text);
create table public.booking_receipts(id uuid,stay uuid,amount numeric);
create table public.bookings(id uuid,bed uuid,advance numeric);
create table public.income_records(id uuid,amount numeric);
grant select on public.memberships,public.properties,public.rooms,public.beds,public.tenants,public.occupancies,public.stayb_followups,public.stayb_requests,public.payment_records,public.booking_receipts,public.bookings,public.income_records to authenticated;
grant update(id_photo_url) on public.tenants to authenticated;
-- Stub the pre-existing admission workflow to check delegation; never used by linking.
create function public.admit_tenant(req uuid,input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare tid uuid:=req;sid uuid;prop uuid:=(input->>'propertyId')::uuid;rid uuid:=(input->>'roomId')::uuid;bid uuid:=(input->>'bedId')::uuid;
begin
 select id into sid from public.occupancies where tenant_id=req and status='active';
 if found then return jsonb_build_object('id',sid,'tenant',jsonb_build_object('id',tid));end if;
 if exists(select from public.tenants where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and status='active' and public.stay_phone_key(phone)=public.stay_phone_key(input->>'phone')) then raise exception 'Phone already belongs to a current tenant';end if;
 sid:=gen_random_uuid();insert into public.tenants values(tid,'d58a3cb8-9b68-4947-b743-0da9f0e27a41',prop,input->>'name',input->>'phone','active',null);
 insert into public.occupancies values(sid,tid,prop,rid,bid,current_date,null,'active',7500);
 insert into public.payment_records values(gen_random_uuid(),sid,8500,'unpaid');
 return jsonb_build_object('id',sid,'tenant',jsonb_build_object('id',tid));
end $$;
create function public.admit_tenant_with_receipt(req uuid,input jsonb,receipt jsonb,previous uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s jsonb;begin s:=public.admit_tenant(req,input);
 if not exists(select from public.booking_receipts where stay=(s->>'id')::uuid) then insert into public.booking_receipts values(gen_random_uuid(),(s->>'id')::uuid,(receipt->>'amount')::numeric);end if;
 return s;end $$;
create function public.readmit_tenant(req uuid,input jsonb,previous uuid) returns jsonb language sql as $$select public.admit_tenant(req,input)$$;
insert into public.memberships values('f1650000-0000-4000-8000-000000000001','d58a3cb8-9b68-4947-b743-0da9f0e27a41','owner'),('f1650000-0000-4000-8000-000000000002','d58a3cb8-9b68-4947-b743-0da9f0e27a41','manager'),('f1650000-0000-4000-8000-000000000003','d58a3cb8-9b68-4947-b743-0da9f0e27a41','staff');
insert into public.properties values('f1650000-0000-4000-8000-000000000101','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic StayB','active',false),('f1650000-0000-4000-8000-000000000102','f1650000-0000-4000-8000-000000000900','Other operator','active',false);
insert into public.rooms values('f1650000-0000-4000-8000-000000000201','f1650000-0000-4000-8000-000000000101','S1','active'),('f1650000-0000-4000-8000-000000000202','f1650000-0000-4000-8000-000000000102','X1','active');
insert into public.bookings values('f1650000-0000-4000-8000-000000000990','f1650000-0000-4000-8000-000000000301',4000);
insert into public.income_records values('f1650000-0000-4000-8000-000000000991',4500);
`)
await db.exec(fs.readFileSync('docs/stayb_monthly_existing_link.sql','utf8'))
async function actor(id){await db.exec('reset role');await db.exec('set role authenticated');await db.query("select set_config('test.uid',$1,false)",[id])}
async function admin(){await db.exec('reset role')}
async function resident(n,name,phone,idPath=null,property=prop,status='active'){
 const room=property===prop?uid(201):uid(202),tid=uid(1000+n),sid=uid(2000+n),bid=uid(3000+n)
 await db.query("insert into public.beds values($1,$2,$3,'occupied')",[bid,room,String(n)])
 await db.query("insert into public.tenants values($1,$2,$3,$4,$5,$6,$7)",[tid,property===prop?org:other,property,name,phone,status,idPath])
 await db.query("insert into public.occupancies values($1,$2,$3,$4,$5,current_date-3,null,$6,7500)",[sid,tid,property,room,bid,status])
 await db.query("insert into public.payment_records values($1,$2,8500,'paid')",[uid(4000+n),sid])
 return {tid,sid,bid}
}
async function form(n,name,phone,proof='fixtureDrive12345'){
 const id=uid(5000+n);await db.query("insert into public.stayb_monthly_admissions values($1,$2,$3,'Synthetic emergency','9000000000',now(),'{}',$4,null,null,null,false)",[id,name,phone,proof]);return id
}
const prince=await resident(1,'Fixture  Prince','+91 9000000001')
const existing=await resident(2,'Existing ID','9000000002','older-private-id-ref')
const missing=await resident(3,'Missing file','9000000003')
const ambiguous1=await resident(4,'Ambiguous','9000000004')
await resident(5,'Ambiguous','+91 9000000004')
const outsider=await resident(6,'Outsider','9000000006',null,foreign)
const departed=await resident(7,'Departed','9000000007',null,prop,'ended')
const f1=await form(1,'fixture prince','9000000001')
const f2=await form(2,'Fixture Prince','+91 9000000001')
const f3=await form(3,'Fixture Prince','9000000001')
const f4=await form(4,'Wrong name','9000000001')
const f5=await form(5,'Ambiguous','9000000004')
const f6=await form(6,'New tenant','9000000010')
const f7=await form(7,'Missing file','9000000003',null)
const f8=await form(8,'Existing ID','9000000002')
const f9=await form(9,'Outsider','9000000006')
const f10=await form(10,'Departed','9000000007')
const snapshot=async()=>(await db.query("select jsonb_build_object('occupancies',(select jsonb_agg(to_jsonb(o) order by id) from occupancies o),'bills',(select jsonb_agg(to_jsonb(p) order by id) from payment_records p),'bookings',(select jsonb_agg(to_jsonb(b) order by id) from bookings b),'receipts',(select jsonb_agg(to_jsonb(r) order by id) from booking_receipts r),'income',(select jsonb_agg(to_jsonb(i) order by id) from income_records i),'identity',(select jsonb_agg(to_jsonb(t)-'id_photo_url' order by id) from tenants t)) x")).rows[0].x
const before=await snapshot()
const inbox=async(history=false)=>(await db.query('select public.stayb_monthly_inbox($1) rows',[history])).rows[0].rows
const link=async(id,stay,attach)=>(await db.query('select public.stayb_monthly_attach_existing($1,$2,$3) result',[id,stay,attach])).rows[0].result
const get=(rows,id)=>rows.find(r=>r.id===id)
await actor(manager)
assert.equal(get(await inbox(),f1).link_status,'owner_required')
assert.equal(get(await inbox(),f1).link_candidate,null)
await assert.rejects(link(f1,prince.sid,false),/owner review required/)
await actor(staff)
assert.deepEqual(await inbox(),[])
await assert.rejects(link(f1,prince.sid,true),/owner review required/)
await actor(owner)
let list=await inbox()
assert.equal(get(list,f1).link_status,'owner_review');assert.equal(get(list,f1).link_candidate.stay_id,prince.sid);assert.equal(get(list,f1).link_candidate.has_id,false)
assert.equal(get(list,f4).link_status,'name_mismatch')
assert.equal(get(list,f5).link_status,'ambiguous')
assert.equal(get(list,f6).link_status,'new')
assert.equal(get(list,f9).link_status,'new')
assert.equal(get(list,f10).link_status,'new')
assert.equal((await db.query('select public.stayb_enquiry_inbox_counts() result')).rows[0].result.monthly,10)
await assert.rejects(link(f4,prince.sid,false),/Name or phone/)
await assert.rejects(link(f5,ambiguous1.sid,false),/More than one active stay/)
await assert.rejects(link(f9,outsider.sid,true),/no longer active/)
await assert.rejects(link(f10,departed.sid,true),/no longer active/)
await assert.rejects(db.query("update public.stayb_monthly_admissions set linked_stay_id=$1 where id=$2",[prince.sid,f1]),/permission denied/)
let first=await link(f1,prince.sid,false);assert.equal(first.status,'linked');assert.equal(first.id_linked,false)
assert.equal(get(await inbox(true),f1).link_status,'linked');assert(!get(await inbox(),f1))
const firstLinkedAt=get(await inbox(true),f1).linked_at
assert.equal((await db.query("select id_photo_url from tenants where id=$1",[prince.tid])).rows[0].id_photo_url,null)
let retry=await link(f1,prince.sid,true);assert.equal(retry.status,'already_linked');assert.equal(retry.id_linked,false)
assert.equal(get(await inbox(true),f1).linked_at,firstLinkedAt)
await assert.rejects(link(f1,existing.sid,true),/already linked to another stay/)
assert.equal(get(await inbox(),f2).link_candidate.has_paperwork,true)
let second=await link(f2,prince.sid,true);assert.equal(second.id_linked,true);assert.equal(second.id_path,org+'/monthly-id/'+f2)
assert.equal((await db.query("select id_photo_url from tenants where id=$1",[prince.tid])).rows[0].id_photo_url,second.id_path)
assert.equal((await link(f2,prince.sid,true)).status,'already_linked')
assert.equal(get(await inbox(),f3).link_candidate.has_id,true)
const third=await link(f3,prince.sid,true);assert.equal(third.id_linked,false);assert.equal(third.id_preserved,true)
assert.equal((await db.query("select id_photo_url from tenants where id=$1",[prince.tid])).rows[0].id_photo_url,second.id_path)
const old=await link(f8,existing.sid,true);assert.equal(old.id_linked,false);assert.equal(old.id_preserved,true)
assert.equal((await db.query("select id_photo_url from tenants where id=$1",[existing.tid])).rows[0].id_photo_url,'older-private-id-ref')
await assert.rejects(link(f7,missing.sid,true),/No saved private Drive ID/)
assert.equal(get(await inbox(),f7).assigned,false)
assert.equal((await link(f7,missing.sid,false)).id_linked,false)
assert.deepEqual(await snapshot(),before)
await admin()
const provenance=(await db.query('select full_name,phone,file_id,linked_by,linked_id_attached from public.stayb_monthly_admissions where id=$1',[f2])).rows[0]
assert.equal(provenance.full_name,'Fixture Prince');assert.equal(provenance.phone,'+91 9000000001');assert.equal(provenance.file_id,'fixtureDrive12345');assert.equal(provenance.linked_by,owner);assert.equal(provenance.linked_id_attached,true)
await actor(owner)
const input={propertyId:prop,roomId:uid(201),bedId:uid(3010),name:'New tenant',phone:'9000000010'}
const normal=(id,receipt=null)=>(db.query('select public.admit_monthly_form($1,$2,$3,null) result',[id,input,receipt]))
await assert.rejects(normal(f1),/already linked/)
await actor(manager)
const newStay=(await normal(f6,{amount:8500})).rows[0].result
assert.equal((await db.query('select count(*)::int n from occupancies where tenant_id=$1',[f6])).rows[0].n,1)
assert.equal((await db.query('select count(*)::int n from payment_records where stay=$1',[newStay.id])).rows[0].n,1)
assert.equal((await db.query('select count(*)::int n from booking_receipts where stay=$1',[newStay.id])).rows[0].n,1)
assert.equal(get(await inbox(true),f6).link_status,'assigned')
assert.equal((await db.query('select id_photo_url from tenants where id=$1',[f6])).rows[0].id_photo_url,org+'/monthly-id/'+f6)
await normal(f6,{amount:8500})
assert.equal((await db.query('select count(*)::int n from booking_receipts where stay=$1',[newStay.id])).rows[0].n,1)
await actor(owner)
await assert.rejects(link(f6,newStay.id,true),/already been assigned/)
assert.equal((await db.query('select public.stayb_enquiry_inbox_counts() result')).rows[0].result.monthly,4)
await admin()
await db.exec('set role anon')
await assert.rejects(link(f1,prince.sid,false),/permission denied/)
await admin()
console.log('PASS existing link: owner only, exact match, no room/rent/receipt changes, ID opt-in, preserve old ID, repeat & additional forms, duplicate assign blocked, history/counts, ordinary admission unchanged.')
}finally{await db.close()}
