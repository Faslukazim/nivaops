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
  await assert.rejects(admit(id(),input), /no longer available/);
  await assert.rejects(admit(id(),{...input,bookingId:id()}), /Booking changed/);
  await assert.rejects(admit(id(),{...input,bookingId:booking, monthlyRent:-1}), /check constraint/);
  assert.equal(await scalar('select status from bookings'),'pending');
  const checkIn = () => admit(tenant,{...input,bookingId:booking,bookingAdvance:9999});
  const stay = (await checkIn()).rows[0].stay;
  assert.equal(stay.booking_id,booking);
  assert.equal(stay.booking_advance,2000);
  assert.equal(await scalar('select status from bookings'),'converted');
  assert.equal((await checkIn()).rows[0].stay.id,stay.id);
  assert.equal(Number(await scalar('select count(*) from payment_records')),1);
  assert.equal(Number(await scalar('select amount from payment_records')),5000);
  await db.exec("update occupancies set status='ended'; update beds set status='available'");
  const next = (await admit(id(),{...input,bookingAdvance:2000})).rows[0].stay;
  assert.equal(next.booking_id,null);
  assert.equal(next.booking_advance,0);
  assert.equal(Number(await scalar(`select amount from payment_records where occupancy_id='${next.id}'`)),7000);
  console.log('Passed: same name, wrong ID, rollback, verified advance, retry, bed reuse.');

  await db.exec(`
    create role anon;
    create role authenticated;
    alter table properties add column name text;
    alter table occupancies add column end_date date;
    create function is_property_member(uuid) returns boolean language sql as 'select true';
    update occupancies set end_date='2026-12-10',deposit_status='held',deposit_amount=500 where status='ended';
    update tenants set status='archived',phone='91 98765 43210' where status='active' and id in (select tenant_id from occupancies where status='ended');
    update beds set status='available';
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20261219000100_returning_tenants.sql','utf8'));
  const lookup = async () => (await db.query('select * from find_stays_by_phone($1,$2)',[property,'+919876543210'])).rows;
  const [old] = await lookup();
  assert.equal(Number(old.held_deposit),500);
  const request = id();
  const again = (patch={}) => db.query('select readmit_tenant($1,$2,$3) as stay',[request,JSON.stringify({...input,phone:'9876543210',joinDate:'2026-12-20',...patch}),old.stay_id]);
  await assert.rejects(again({phone:'9999999999'}),/Previous stay/);
  await assert.rejects(again({joinDate:'2026-12-09'}),/Previous stay/);
  const returned = (await again()).rows[0].stay;
  assert.equal(returned.previous_stay_id,old.stay_id);
  assert.equal(returned.booking_advance,0);
  assert.equal(returned.id,(await again()).rows[0].stay.id);
  assert.equal((await lookup()).length,1);
  assert.equal((await lookup())[0].current_stay,true);
  assert.equal(await scalar("select count(*)::int from occupancies where status='ended' and deposit_status='held' and deposit_amount=500"),1);
  console.log('Passed phone match, deposit isolation, wrong phone, dates, linked return and retry.');
} finally { await db.close(); }
