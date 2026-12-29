import assert from 'node:assert/strict'
import fs from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
const db=new PGlite()
const admin='06d41f5f-07c6-4922-9456-3e935eef72e7',unrelated='20000000-0000-4000-8000-000000000001',owner='20000000-0000-4000-8000-000000000002',org='20000000-0000-4000-8000-000000000003'
const sql=fs.readFileSync(new URL('../supabase/migrations/20261229030439_enterprise_platform_admin_acl.sql',import.meta.url),'utf8')
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to anon,authenticated,service_role;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,email_change text,email_change_token_new text,email_change_token_current text,updated_at timestamptz,banned_until timestamptz,last_sign_in_at timestamptz,raw_app_meta_data jsonb);
 create table auth.identities(user_id uuid,provider text,identity_data jsonb);
 create table public.organizations(id uuid primary key,name text,approved boolean,plan text,created_at timestamptz);
 create table public.memberships(organization_id uuid,user_id uuid,role text,created_at timestamptz);
 create table public.properties(id uuid,organization_id uuid);
 create table public.tenants(id uuid,property_id uuid,status text);
 create table public.occupancies(tenant_id uuid,status text,bed_id uuid);
 create table public.beds(id uuid);
 insert into auth.users(id,email,raw_app_meta_data) values('${admin}','synthetic-admin@example.invalid','{"provider":"email"}'),('${unrelated}','synthetic-unrelated@example.invalid','{}'),('${owner}','synthetic-owner@example.invalid','{}');
 insert into auth.identities values('${owner}','email','{"email":"synthetic-owner@example.invalid"}');
 insert into public.organizations values('${org}','Synthetic workspace',false,'starter',now());
 insert into public.memberships values('${org}','${owner}','owner',now());
 `)
 // Production-only fingerprint guard is verified against the live catalog independently.
 await db.exec(sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION')))
 const asRole=async(role,id='')=>db.exec(`reset role; set role ${role}; select set_config('request.jwt.claim.sub','${id}',false)`)
 const q=async(s)=>(await db.query(s)).rows
 const mutations=[
  `select public.admin_approve_org('${org}'::uuid,'pro'::text)`,
  `select public.admin_reject_org('${org}'::uuid)`,
  `select public.admin_set_banned('${owner}'::uuid,true)`,
  `select public.admin_set_plan('${org}'::uuid,'pro')`,
  `select public.admin_update_user_email('${owner}'::uuid,'synthetic-edited@example.invalid')`
 ]
 await asRole('anon')
 await assert.rejects(q('select * from public.admin_list_orgs()'),/permission denied/)
 for(const call of mutations)await assert.rejects(q(call),/permission denied/)
 await asRole('authenticated',unrelated)
 assert.deepEqual(await q('select * from public.admin_list_orgs()'),[])
 for(const call of mutations)await assert.rejects(q(call),/authorized/i)
 await asRole('authenticated',owner)
 assert.deepEqual(await q('select * from public.admin_list_orgs()'),[])
 for(const call of mutations)await assert.rejects(q(call),/authorized/i)
 // Null authenticated principal must also fail closed.
 await asRole('authenticated')
 assert.deepEqual(await q('select * from public.admin_list_orgs()'),[])
 for(const call of mutations)await assert.rejects(q(call),/authorized/i)
 await asRole('authenticated',admin)
 let rows=await q('select * from public.admin_list_orgs()');assert.equal(rows.length,1);assert.equal(rows[0].org_name,'Synthetic workspace')
 await q(mutations[0]);await q(mutations[2]);await q(mutations[4]);await q(mutations[3])
 rows=await q('select * from public.admin_list_orgs()');assert.equal(rows[0].approved,true);assert.equal(rows[0].plan,'pro');assert.equal(rows[0].banned,true);assert.equal(rows[0].owner_email,'synthetic-edited@example.invalid')
 await q(mutations[1]);assert.deepEqual(await q('select * from public.admin_list_orgs()'),[])
 console.log('PASS: anon denied; unrelated and organization owner cannot read or mutate platform admin data; null principal denied; configured platform administrator maintains intended operations. Synthetic database only.')
}finally{await db.close()}
