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
} finally { await db.close(); }
