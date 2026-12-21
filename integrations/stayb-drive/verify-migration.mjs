import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Local in-memory PostgreSQL, never a Supabase connection.
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const db = new PGlite()
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema stayb_admission_private;
    create table public.stayb_requests(id uuid default gen_random_uuid() primary key, phone text,
      arrival date, details jsonb, closed boolean default false, short_id_attached boolean default false,
      created_at timestamptz default now());
    create unique index on public.stayb_requests(phone,arrival) where not closed;
    create table stayb_admission_private.request_ids(uploaded_at timestamptz);
    create function stayb_admission_private.is_manager() returns boolean language sql
      as $$ select coalesce(current_setting('test.manager',true),'no')='yes' $$;
    create function public.stayb_request(kind text,joining date,resident text,mobile text,info jsonb) returns void
      language sql as $$ insert into public.stayb_requests(phone,arrival,details) values(mobile,joining,info) $$;
  `)
  await db.exec(await readFile(new URL('../../supabase/migrations/20261221185000_stayb_short_drive_preview.sql',import.meta.url),'utf8'))
  const {rows:[dates]}=await db.query(`select ((now() at time zone 'Asia/Kolkata')::date)::text as joining,
    ((now() at time zone 'Asia/Kolkata')::date+1)::text as checkout`)
  const id=randomUUID(),file='synthetic-drive-file-1'
  const args=[id,'standard',dates.joining,'Synthetic Guest','6000000000',
    JSON.stringify({room:'nonac',food:'with',flow:'short_stay_request_v5',accepted:true,arrivalTime:'03:00',checkout:dates.checkout}),'a'.repeat(64)]
  const q='select public.stayb_drive_short_prepare($1,$2,$3,$4,$5,$6,$7) v'
  const f='select public.stayb_drive_short_finish($1,$2) v'
  const v=async (s,p)=> (await db.query(s,p)).rows[0].v
  await db.exec('set role anon')
  await assert.rejects(db.query(q,args),{code:'42501'})
  await db.exec('set role authenticated')
  await assert.rejects(db.query(q,args),{code:'42501'})
  await db.exec('set role service_role')
  assert.equal(await v(q,args),'ready')
  assert.equal(await v(q,args),'ready')
  await assert.rejects(db.query(q,[randomUUID(),...args.slice(1)]),{code:'55P03'})
  await assert.rejects(db.query(q,[...args.slice(0,6),'b'.repeat(64)]),{code:'22023'})
  await assert.rejects(db.query(f,[randomUUID(),file]),{code:'22023'})
  await db.exec('reset role')
  assert.equal(await v('select count(*)::int v from public.stayb_requests'),0)
  await db.exec('set role service_role')
  assert.equal(await v(f,[id,file]),'saved')
  assert.equal(await v(f,[id,file]),'saved')
  assert.equal(await v(q,args),'saved')
  await assert.rejects(db.query(f,[id,'another-synthetic-file']),{code:'22023'})
  await assert.rejects(db.query(q,[randomUUID(),...args.slice(1)]),{code:'23505'})
  await db.exec('reset role')
  const r=(await db.query('select * from public.stayb_requests')).rows
  assert.equal(r.length,1);assert.equal(r[0].short_id_attached,true);assert.equal(r[0].details.early,'03:00')
  assert.equal(await v('select count(*)::int v from stayb_admission_private.request_ids'),0)
  const shortref='select public.stayb_short_drive_ref($1) v'
  await db.exec('set role authenticated')
  await assert.rejects(db.query(shortref,[r[0].id]),{code:'42501'})
  await db.exec("set test.manager='yes'")
  assert.deepEqual(await v(shortref,[r[0].id]),{upload:id,file})
  await assert.rejects(db.query('select public.stayb_drive_short_mark_removed($1,$2)',[r[0].id,id]),{code:'42501'})
  await db.exec("reset role; set role service_role")
  await db.query('select public.stayb_drive_short_mark_removed($1,$2)',[r[0].id,id])
  await db.exec('reset role')
  assert.equal(await v('select short_id_attached v from public.stayb_requests'),false)
  assert.equal(await v(shortref,[r[0].id]),null)
  console.log('PASS: Postgres permission gates, reservation bounds, idempotent finalization, no ID bytes, manager-only reference, and removal.')
} finally { await db.close() }
