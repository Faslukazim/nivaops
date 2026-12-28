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
insert into properties(id,organization_id,name) values ('d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Fixture');
insert into properties(id,organization_id,name) values ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Other');
insert into rooms(id,property_id,room_number,capacity) values('00000000-0000-4000-8000-000000000011','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','G3',1),('00000000-0000-4000-8000-000000000012','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','S4',1),('00000000-0000-4000-8000-000000000013','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','S2',1);
insert into beds(id,room_id,bed_number,status) values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','1','occupied'),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000012','1','available'),('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000013','1','available');
insert into tenants(id,organization_id,property_id,name,phone,join_date) values('00000000-0000-4000-8000-000000000020','d58a3cb8-9b68-4947-b743-0da9f0e27a41','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','Fixture old','1000000001',current_date-10);
savepoint finance;
insert into occupancies(tenant_id,property_id,room_id,bed_id,monthly_rent,start_date,status,notice_end_date,extension_from,rent_due_day,deposit_amount,deposit_status)
 values('00000000-0000-4000-8000-000000000020','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',7500,'2026-10-25','active','2026-12-28','2026-12-10',10,500,'held');
update nivaops_review.extension_rollout_gate set receipt_enabled=true;
insert into payment_records(occupancy_id,tenant_id,property_id,month,amount,due_day)
select id,tenant_id,property_id,'2026-12',7500,10 from occupancies where not exists(select from payment_records where month='2026-12');
set local role authenticated;
do $$
declare b uuid; p jsonb; req jsonb; resolved jsonb;
begin
 select id into strict b from payment_records where month='2026-12';
 p:=public.stayb_extension_projection_snapshot(array[b])->'projections'->0;
 if p is null then raise exception 'Missing extension';end if;
 req:=jsonb_build_object('orgId',p->>'orgId','billId',b,'stayId',p->>'stayId','expectedReceived',0,'expectedRevision',p->>'revision','amount',400000,'method','upi','date','2026-12-26','reason','Synthetic payment only','reference','fixture-test-990','actualReceiptConfirmed',true,'id',gen_random_uuid());
 p:=public.stayb_record_extension_early_receipt(req);
 resolved:=public.stayb_decide_extension(jsonb_build_object('billId',b,'outcome','renewal','revision',p->>'revision','credit',0,'balance',350000,'confirmed',true,'reason','Fixture only'));
 req:=req||jsonb_build_object('id',gen_random_uuid(),'reference','fixture-renewal','amount',350000,'expectedReceived',400000,'expectedRevision',resolved->>'revision');
 begin
   perform public.stayb_record_extension_early_receipt(req||jsonb_build_object('amount',350001,'id',gen_random_uuid()));
   raise exception 'Overpayment accepted';
 exception when raise_exception then
   if sqlerrm not like 'Bill or notice changed.%' then raise;end if;
 end;
 resolved:=public.stayb_record_extension_early_receipt(req);
 if (resolved->>'signedBalance')::bigint is distinct from 0 then raise exception 'Incorrect net';end if;
 perform public.stayb_post_extension(b,resolved->>'revision',true);
 perform public.stayb_post_extension(b,resolved->>'revision',true);
end $$;
reset role;
do $$
begin
 if (select count(*) from occupancies where status='active' and deposit_status='held' and notice_end_date is null)<>1 then raise exception 'Checkout not settled';end if;
 if (select sum(value) from nivaops_review.money_sources('d58a3cb8-9b68-4947-b743-0da9f0e27a41') where kind='rent' and day=date '2026-12-26' and source_key like 'extension:%') is distinct from 7500::numeric then raise exception 'Cash mismatch';end if;
end $$;
set local role authenticated;
do $$
declare report jsonb; gross numeric; paid numeric; expected numeric;
begin
 report:=public.finance_period('d58a3cb8-9b68-4947-b743-0da9f0e27a41','2026-12');
 select sum((v->>'gross')::numeric) into gross from jsonb_array_elements(report->'properties') v;
 select sum((v->>'value')::numeric) into paid from jsonb_array_elements(report->'cash') v where v->>'day'='2026-12-26';
 expected:=case when exists(select from occupancies where status='ended') then 4500 else 7500 end;
 if gross is distinct from expected or paid is distinct from (case when expected=4500 then 4000 else 7500 end)
 then raise exception 'Report mismatch gross %, paid %, expected %',gross,paid,expected;end if;
end $$;
rollback to finance;
savepoint finance;
insert into occupancies(tenant_id,property_id,room_id,bed_id,monthly_rent,start_date,status,notice_end_date,extension_from,rent_due_day,deposit_amount,deposit_status)
 values('00000000-0000-4000-8000-000000000020','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',7500,'2026-10-25','active','2026-12-28','2026-12-10',10,500,'held');
update nivaops_review.extension_rollout_gate set receipt_enabled=true;
insert into payment_records(occupancy_id,tenant_id,property_id,month,amount,due_day)
select id,tenant_id,property_id,'2026-12',7500,10 from occupancies where not exists(select from payment_records where month='2026-12');
set local role authenticated;
do $$
declare b uuid; p jsonb; req jsonb; resolved jsonb;
begin
 select id into strict b from payment_records where month='2026-12';
 p:=public.stayb_extension_projection_snapshot(array[b])->'projections'->0;
 if p is null then raise exception 'Missing extension';end if;
 req:=jsonb_build_object('orgId',p->>'orgId','billId',b,'stayId',p->>'stayId','expectedReceived',0,'expectedRevision',p->>'revision','amount',400000,'method','upi','date','2026-12-26','reason','Synthetic payment only','reference','fixture-test-990','actualReceiptConfirmed',true,'id',gen_random_uuid());
 p:=public.stayb_record_extension_early_receipt(req);
 resolved:=public.stayb_decide_extension(jsonb_build_object('billId',b,'outcome','extension','revision',p->>'revision','credit',50000,'balance',0,'confirmed',true,'reason','Fixture only'));
 if (resolved->>'signedBalance')::bigint is distinct from 0 then raise exception 'Incorrect net';end if;
 perform public.stayb_post_extension(b,resolved->>'revision',true);
 perform public.stayb_post_extension(b,resolved->>'revision',true);
end $$;
reset role;
do $$
begin
 if (select count(*) from occupancies where status='ended' and deposit_status='adjusted')<>1 then raise exception 'Checkout not settled';end if;
 if (select sum(value) from nivaops_review.money_sources('d58a3cb8-9b68-4947-b743-0da9f0e27a41') where kind='rent' and day=date '2026-12-26' and source_key like 'extension:%') is distinct from 4000::numeric then raise exception 'Cash mismatch';end if;
end $$;
set local role authenticated;
do $$
declare report jsonb; gross numeric; paid numeric; expected numeric;
begin
 report:=public.finance_period('d58a3cb8-9b68-4947-b743-0da9f0e27a41','2026-12');
 select sum((v->>'gross')::numeric) into gross from jsonb_array_elements(report->'properties') v;
 select sum((v->>'value')::numeric) into paid from jsonb_array_elements(report->'cash') v where v->>'day'='2026-12-26';
 expected:=case when exists(select from occupancies where status='ended') then 4500 else 7500 end;
 if gross is distinct from expected or paid is distinct from (case when expected=4500 then 4000 else 7500 end)
 then raise exception 'Report mismatch gross %, paid %, expected %',gross,paid,expected;end if;
end $$;
rollback to finance;
