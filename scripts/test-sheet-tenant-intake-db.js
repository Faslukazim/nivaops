import { PGlite } from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`
create role authenticated; create role anon; create schema auth;
create function auth.uid() returns uuid language sql as $$ select current_setting('app.user_id',true)::uuid $$;
create table organizations(id uuid primary key);
create table memberships(organization_id uuid,user_id uuid,role text);
create function is_org_member(org uuid) returns boolean language sql as $$ select exists (select 1 from public.memberships where organization_id=org and user_id=auth.uid()) $$;
create table properties(id uuid primary key,organization_id uuid,name text,status text);
create table rooms(id uuid primary key,property_id uuid,room_number text,status text);
create table beds(id uuid primary key,room_id uuid,bed_number text,status text);
create table tenants(id uuid primary key default gen_random_uuid(),organization_id uuid,property_id uuid,name text,phone text,join_date date,status text);
create table occupancies(tenant_id uuid, property_id uuid,room_id uuid,bed_id uuid,monthly_rent numeric,
payment_status text,start_date date,status text,rent_due_day integer,deposit_amount numeric,deposit_status text,
deposit_pre_accounted boolean,admission_fee numeric,move_in_collection numeric);
create unique index active_bed on occupancies(bed_id) where status='active';
grant usage on schema auth to authenticated;
grant select on organizations,memberships,properties,rooms to authenticated;
grant select,insert on tenants,occupancies to authenticated;
grant select,update on beds to authenticated;
insert into organizations values ('00000000-0000-0000-0000-000000000010'),('00000000-0000-0000-0000-000000000020');
insert into memberships values ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','manager');
insert into properties values ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000010','Main Hostel','active');
insert into rooms values ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000011','01','active');
insert into beds values ('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000012','1','available'),('00000000-0000-0000-0000-000000000014','00000000-0000-0000-0000-000000000012','2','reserved');
`);
await db.exec(await readFile('supabase/migrations/20261206_sheet_tenant_intake.sql','utf8'));
await db.exec("set role authenticated; set app.user_id='00000000-0000-0000-0000-000000000001'");
const u = n => '00000000-0000-0000-0000-0000000000'+n;
const send = (key,phone,bed='1',org=u(10)) => db.query(
 'select import_sheet_tenant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as id',
 [org,u(key),'Fixture Resident',phone,'Main Hostel','01',bed,'2026-01-19',7500,500]);
const first = (await send(42,'919876543210')).rows[0].id;
assert.equal((await send(42,'919876543210')).rows[0].id,first);
await assert.rejects(send(43,'919876543210'),/already uses this phone/);
await assert.rejects(send(44,'919876543211'),/not available/);
await assert.rejects(send(45,'919876543211','2'),/not available/);
await assert.rejects(send(46,'919876543211','3'),/not found/);
await assert.rejects(send(47,'919876543211','1',u(20)),/Only an owner or manager/);
assert.equal((await db.query('select count(*)::int as n from tenants')).rows[0].n,1);
const occ = (await db.query('select payment_status,rent_due_day,deposit_status,deposit_pre_accounted,admission_fee from occupancies')).rows[0];
assert.deepEqual(occ,{payment_status:'Unpaid',rent_due_day:19,deposit_status:'held',deposit_pre_accounted:true,admission_fee:'0'});
await db.exec("set role anon");
await assert.rejects(send(48,'919876543211'),/permission denied/);
await db.close();
console.log('Transactional intake SQL passed: authorized, idempotent, rejects reserved/occupied/wrong-org, no rent paid.');
