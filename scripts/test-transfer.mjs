import assert from 'node:assert/strict';
import fs from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_ENTRY ?? '@electric-sql/pglite');
const db = new PGlite();
const ids = Array.from({ length: 12 }, () => crypto.randomUUID());
const [org, a, b, r1, r2, oldBed, newBed, tenant, stay, other, outsider, reserved] = ids;
const run = async sql => db.exec(sql);
const value = async sql => (await db.query(sql)).rows[0];
const move = (bed = newBed, from = oldBed, property = b, room = r2) =>
  db.query('select transfer_tenant_bed($1,$2,$3,$4,$5,$6)', [stay, tenant, from, property, room, bed]);
try {
  await run(`
    create role anon; create role authenticated;
    create table properties(id uuid primary key, organization_id uuid, status text);
    create table rooms(id uuid primary key, property_id uuid, status text);
    create table beds(id uuid primary key, room_id uuid, status text);
    create table tenants(id uuid primary key, property_id uuid, organization_id uuid, status text);
    create table occupancies(id uuid primary key, tenant_id uuid, property_id uuid, room_id uuid, bed_id uuid, status text, monthly_rent int, deposit_amount int);
    create table bookings(bed_id uuid, status text);
    create table payment_records(occupancy_id uuid,property_id uuid,month text,status text,amount int);
    insert into properties values ('${a}','${org}','active'), ('${b}','${org}','active');
    insert into rooms values ('${r1}','${a}','active'), ('${r2}','${b}','active');
    insert into beds values ('${oldBed}','${r1}','occupied'), ('${newBed}','${r2}','available'),
      ('${other}','${r2}','occupied'), ('${reserved}','${r2}','reserved');
    insert into tenants values ('${tenant}','${a}','${org}','active');
    insert into occupancies values ('${stay}','${tenant}','${a}','${r1}','${oldBed}','active',7500,500);
    insert into payment_records values ('${stay}','${a}',to_char(now() at time zone 'Asia/Kolkata','YYYY-MM'),'paid',7500);
  `);
  await run(fs.readFileSync('supabase/migrations/20261215000200_transfer_tenant_bed.sql','utf8'));
  await assert.rejects(move(other), /unavailable/);
  await assert.rejects(move(reserved), /unavailable/);
  await assert.rejects(move(newBed, oldBed, a), /unavailable/);
  await run(`update properties set organization_id='${outsider}' where id='${b}'`);
  await assert.rejects(move(), /unavailable/);
  await run(`update properties set organization_id='${org}'; insert into bookings values ('${newBed}','pending')`);
  await assert.rejects(move(), /unavailable/);
  await run("update bookings set status='cancelled'; alter table beds add constraint test_rollback check (status <> 'available' or id <> '"+oldBed+"')");
  await assert.rejects(move(), /test_rollback/);
  assert.equal((await value('select property_id from tenants')).property_id,a);
  await run('alter table beds drop constraint test_rollback');
  await move();
  await assert.rejects(move(), /stay changed/);
  assert.deepEqual(await value('select * from occupancies'), {id:stay,tenant_id:tenant,property_id:b,room_id:r2,bed_id:newBed,status:'active',monthly_rent:7500,deposit_amount:500});
  assert.equal((await value('select property_id from tenants')).property_id,b);
  assert.deepEqual(await value('select property_id,amount,status from payment_records'),{property_id:a,amount:7500,status:'paid'});
  assert.equal((await value(`select status from beds where id='${oldBed}'`)).status,'available');
  assert.equal((await value(`select status from beds where id='${newBed}'`)).status,'occupied');
  await run(`update payment_records set status='unpaid',property_id='${b}'`);
  await move(oldBed,newBed,a,r1);
  assert.equal((await value('select property_id from payment_records')).property_id,a);
  console.log('Passed transfers, stale requests, reserved/occupied beds, property checks, rollback, payment attribution.');
} finally { await db.close(); }
