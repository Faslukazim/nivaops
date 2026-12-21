import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
await db.exec(`
create role anon;
create role authenticated;
create schema stayb_admission_private;
grant usage on schema stayb_admission_private to anon,authenticated;
create table public.stayb_requests(id uuid primary key default gen_random_uuid(), property_id uuid, plan text,
 arrival date, full_name text, phone text, details jsonb, closed boolean not null default false,
 created_at timestamptz not null default now());
create unique index stayb_open_request on public.stayb_requests(phone,arrival) where not closed;
create function stayb_admission_private.is_manager() returns boolean language sql as
 $$select coalesce(current_setting('fixture.member',true),'')='manager'$$;
CREATE OR REPLACE FUNCTION public.stayb_request(kind text, joining date, resident text, mobile text, info jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 if joining not between today and today+7 or kind not in ('ac','standard','elite')
 or info->>'accepted' is distinct from 'true' then raise exception 'Review date and contact details'; end if;
 perform pg_advisory_xact_lock(72199204);
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info);
end $function$

`)
await db.exec(fs.readFileSync('supabase/migrations/20261221101412_short_stay_request_id.sql','utf8'))
const rows=async (query,params)=>(await db.query(query,params)).rows
const [{today,checkout}]=await rows(`select t::text today,(t+1)::text checkout from (select (now() at time zone 'Asia/Kolkata')::date t) q`)
const publicRpc='select public.stayb_short_request_with_id($1,$2,$3,$4,$5,$6)'
const info={flow:'short_stay_request_v5',accepted:true,room:'nonac',food:'with',arrivalTime:'03:00',checkout,spoof:'drop this'}
const file=Buffer.from('%PDF-1.4\nSynthetic fixture only\n%%EOF').toString('base64')
const submit = (proof, phone='9000000000', details=info)=>rows(publicRpc,['standard',today,'Sample Fixture',phone,details,proof])
await db.exec('set role anon')
await assert.rejects(submit(null),/Choose a photo/)
await assert.rejects(submit(Buffer.from('<html>not a document</html>').toString('base64')),/Unsupported ID/)
await assert.rejects(submit(file,'9000000000',{...info,arrivalTime:'not a time'}),/Review/)
await assert.rejects(rows('select * from stayb_admission_private.request_ids'),/permission denied/)
await assert.rejects(rows("select public.stayb_short_request_id('00000000-0000-0000-0000-000000000000')"),/permission denied/)
await submit(file)
await assert.rejects(submit(file),e=>e.code==='23505')
await db.exec('reset role')
const [request]=await rows('select * from public.stayb_requests')
assert.equal((await rows('select count(*)::int as count from public.stayb_requests'))[0].count,1)
assert.equal(request.short_id_attached,true)
assert.equal(request.details.spoof,undefined)
assert.equal(request.details.early,'03:00')
assert.equal((await rows('select count(*)::int as count from stayb_admission_private.request_ids'))[0].count,1)
await db.exec("set role authenticated;select set_config('fixture.member','staff',false)")
const download = (remove=false)=>rows('select public.stayb_short_request_id($1,$2) as result',[request.id,remove])
await assert.rejects(download(),/manager access required/)
await assert.rejects(download(true),/manager access required/)
await assert.rejects(rows('select * from stayb_admission_private.request_ids'),/permission denied/)
await db.exec("select set_config('fixture.member','manager',false)")
const [{result}]=await download()
assert.equal(result.type,'application/pdf')
assert.equal(Buffer.from(result.base64,'base64').toString('base64'),file)
assert.deepEqual((await download(true))[0].result,{removed:true})
assert.equal((await download())[0].result,null)
await db.exec('reset role')
assert.equal((await rows('select short_id_attached from public.stayb_requests'))[0].short_id_attached,false)
await submit(file,'9000000001')
await rows("delete from public.stayb_requests where phone='9000000001'")
assert.equal((await rows('select count(*)::int count from stayb_admission_private.request_ids'))[0].count,0)
await db.close()
console.log('PASS required and valid files, atomic duplicate guard, private access, manager download/removal and delete cascade')
