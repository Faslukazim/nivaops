import assert from 'node:assert/strict';
import fs from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_ENTRY ?? '@electric-sql/pglite');
const db = new PGlite();
const id = () => crypto.randomUUID();
const property = id(), room = id(), bed = id(), booking = id(), tenant = id();
const input = { propertyId: property, roomId: room, bedId: bed, name: 'Sample', phone: '123',
  joinDate: '2026-12-01', monthlyRent: 7000, depositAmount: 0, admissionFee: 0, rentDueDay: 1 };
const admit = (request, data) => db.query('select admit_tenant($1,$2) as stay', [request, JSON.stringify(data)]);
const scalar = async sql => Object.values((await db.query(sql)).rows[0])[0];
try {
  await db.exec(`
    create table properties(id uuid, organization_id uuid);
    create table rooms(id uuid, property_id uuid, room_number text);
    create table beds(id uuid, room_id uuid, bed_number text, status text);
    create table tenants(id uuid primary key, organization_id uuid, property_id uuid, name text, phone text, join_date date, status text);
    create table bookings(id uuid primary key, property_id uuid, room_id uuid, bed_id uuid, name text, status text, advance_amount numeric);
    create table occupancies(id uuid primary key default gen_random_uuid(), tenant_id uuid, property_id uuid, room_id uuid,
      bed_id uuid, monthly_rent numeric check(monthly_rent>0), payment_status text, payment_date date, start_date date,
      rent_due_day int, status text, deposit_amount numeric, deposit_status text, admission_fee numeric, move_in_collection numeric);
    create table payment_records(occupancy_id uuid, month text, status text, amount numeric);
    create function bill() returns trigger language plpgsql as $$ begin
      insert into payment_records values(new.id,'2026-12','unpaid',new.monthly_rent); return new; end $$;
    create trigger bill after insert on occupancies for each row execute function bill();
    insert into properties values('${property}',gen_random_uuid());
    insert into rooms values('${room}','${property}','101');
    insert into beds values('${bed}','${room}','1','reserved');
    insert into bookings values('${booking}','${property}','${room}','${bed}','Sample','pending',2000);
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20261215000100_link_booking_to_stay.sql', 'utf8'));
  await db.exec(`create role anon;create role authenticated;
    alter table properties add column name text;
    alter table occupancies add column end_date date,add column admission_details jsonb,add column checked_in_on date,add column promised_on date;
    alter table bookings add column phone text default '919876543210',add column expected_join_date date default current_date;
    create function is_property_member(uuid) returns boolean language sql as 'select true';`);
  await db.exec(fs.readFileSync('supabase/migrations/20261219000100_returning_tenants.sql','utf8'));
  const sql=fs.readFileSync('supabase/migrations/20261221170000_booking_workflow.sql','utf8');
  await db.exec(sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.admit_tenant('),sql.indexOf('CREATE OR REPLACE FUNCTION public.finance_period(')));
  const data={...input,joinDate:'2025-12-01',bookingId:booking,bookingAdvance:2000,moveInCollection:7000,phone:'+919876543210',promisedOn:'2027-01-03'};
  for(const change of [{name:'Other'},{phone:'919876543211'},{bookingAdvance:3000},{joinDate:'2100-01-01'}])
    await assert.rejects(admit(tenant,{...data,...change}),/Booking changed|future stay/);
  assert.equal(await scalar('select status from bookings'),'pending');
  await admit(tenant,data);
  assert.equal(await scalar('select status from bookings'),'converted');
  assert.equal(await scalar('select promised_on::text from occupancies'),'2027-01-03');
  console.log('PASS identity, dates, credit and payment promise');
} catch(e){console.error(e.message,e.where);process.exitCode=1;} finally {await db.close();}
