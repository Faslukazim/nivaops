-- Disposable isolated fixture only. Require the harness transaction before any insert.
savepoint fixture_guard;
do $$
begin
 if current_setting('listen_addresses')<>'' or current_setting('cron.launch_active_jobs',true) is distinct from 'off'
   or exists(select from public.organizations) or exists(select from auth.users)
 then raise exception 'Requires empty, offline rehearsal cluster'; end if;
end $$;
set local timezone='Asia/Kolkata';
insert into auth.users(id) values('00000000-0000-4000-8000-000000000099');
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000099';
insert into organizations(id,name) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture only');
insert into memberships(organization_id,user_id,role) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','00000000-0000-4000-8000-000000000099','owner');
insert into auth.users(id) values('00000000-0000-4000-8000-000000000088');
insert into organizations(id,name) values('00000000-0000-4000-8000-000000000087','Other');
insert into memberships(organization_id,user_id,role) values('00000000-0000-4000-8000-000000000087','00000000-0000-4000-8000-000000000088','owner');
insert into properties(id,organization_id,name) values('d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture');
