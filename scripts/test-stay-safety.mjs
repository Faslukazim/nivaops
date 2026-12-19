import assert from 'node:assert/strict';
import fs from 'node:fs';
import { received, matchesResident, restoreBlock, nextRenewal, incoming } from '../src/utils/stayReview.js';
import { allRows } from '../src/services/pages.js';
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite');
const sample={name:'Sample',roomNumber:'S2',propertyName:'Elite',phone:'919876541234',bedNumber:2};
for(const q of ['room S2 bed 2','S2 sample','+91 98765 41234','elite s2']) assert(matchesResident(sample,q));
for(const q of ['12','room S21','bed 3']) assert(!matchesResident(sample,q));
assert.equal(received({status:'paid',amount_collected:3000,partial_total:4000}),7000);
assert.equal(received({status:'unpaid',amount:3000,partial_total:4000}),4000);
assert.equal(nextRenewal({rentDueDay:10,joinDate:'2026-12-10'},'2026-12-10'),'2027-01-10');
assert(restoreBlock({linked:true,bedStatus:'available'}));
assert(incoming([{bed_id:'a',status:'pending'}],{bedId:'a'}));
const list=Array.from({length:423},(_,n)=>n);
assert.deepEqual(await allRows({range:(a,b)=>({data:list.slice(a,b+1)})}),list);
const db=new PGlite();
const id=crypto.randomUUID();
const one=async sql=>Object.values((await db.query(sql)).rows[0])[0];
try {
await db.exec(`
create role anon; create role authenticated;
create function is_property_member(uuid) returns boolean language sql as 'select true';
create function is_org_owner_or_manager(uuid) returns boolean language sql as 'select true';
create function stay_phone_key(text) returns text language sql as 'select $1';
create function find_stays_by_phone(uuid,text) returns table(current_stay boolean,stay_id uuid) language sql as 'select false,null::uuid';
create table stayb_food(stay uuid,included boolean);
create table properties(id uuid,organization_id uuid);
create table tenants(id uuid,status text,name text,phone text,join_date date);
create table rooms(id uuid,property_id uuid,status text);
create table beds(id uuid,room_id uuid,status text);
create table bookings(bed_id uuid,status text);
create table occupancies(id uuid,property_id uuid,room_id uuid,bed_id uuid,tenant_id uuid,status text,
previous_stay_id uuid,deposit_status text,deposit_settled_at timestamptz,checkout_summary jsonb,
end_date date,notice_end_date date,notice_deposit_action text,extension_from date,extension_no_food boolean,
start_date date,monthly_rent numeric check(monthly_rent<20000),rent_due_day integer,deposit_amount numeric,admission_fee numeric,
move_in_collection numeric,correction_reason text);
insert into tenants values('${id}','archived','Original','123',current_date);
insert into beds values('${id}','${id}','available');
insert into rooms values('${id}','${id}','active');
insert into occupancies values('${id}','${id}','${id}','${id}','${id}','ended',null,'returned');
`);
await db.exec(fs.readFileSync('supabase/migrations/20261219000200_stay_safety.sql','utf8'));
const restore=()=>db.query('select restore_ended_stay($1,$1)',[id]);
await assert.rejects(restore(),/settlement/);
await db.exec(`update occupancies set deposit_status='held';insert into bookings values('${id}','pending')`);
await assert.rejects(restore(),/unavailable/);
await db.exec(`delete from bookings;insert into occupancies(previous_stay_id) values('${id}')`);
await assert.rejects(restore(),/later stay/);
await db.exec('delete from occupancies where id is null');
await restore();
assert.equal(await one('select status from beds'),'occupied');
assert.equal(await one('select status from tenants'),'active');
await assert.rejects(restore());
const edit=rent=>db.query('select edit_current_stay($1,$1,$1,$2,$3)',[id,{name:'Updated',phone:'123'},{monthly_rent:rent}]);
await assert.rejects(edit(21000),/constraint/);
assert.equal(await one('select name from tenants'),'Original');
await edit(7500);
assert.equal(await one('select name from tenants'),'Updated');
console.log('PASS directory, receipts, pagination, restore guards, edit rollback');
} finally {await db.close();}
