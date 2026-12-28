set local lock_timeout='4s';
create table nivaops_review.monthly_archive_events(
 id bigint generated always as identity primary key,
 form uuid not null references public.stayb_monthly_admissions(id),
 archived boolean not null, actor uuid not null, happened_at timestamptz not null default clock_timestamp()
);
create index monthly_archive_current on nivaops_review.monthly_archive_events(form,id desc);
alter table nivaops_review.monthly_archive_events enable row level security;
revoke all on nivaops_review.monthly_archive_events from public,anon,authenticated,service_role;

create function public.stayb_form_visible(p_form uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is true and
 not coalesce((select archived from nivaops_review.monthly_archive_events where form=p_form order by id desc limit 1),false)
$$;
create policy monthly_active_forms on public.stayb_monthly_admissions as restrictive for select to authenticated using(public.stayb_form_visible(id));
create function nivaops_review.guard_monthly_archival() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select archived from nivaops_review.monthly_archive_events where form=old.id order by id desc limit 1)
 then raise exception 'Restore this admission first'; end if;
 return new;
end$$;
revoke all on function nivaops_review.guard_monthly_archival() from public,anon,authenticated,service_role;
create trigger guard_monthly_archive before update of linked_stay_id on public.stayb_monthly_admissions for each row execute function nivaops_review.guard_monthly_archival();

create function public.stayb_archived_forms() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.is_org_owner('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is not true then return null; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'archived',e.archived,'name',a.full_name,'version',e.id::text) order by e.id desc)
 from (select distinct on(form) * from nivaops_review.monthly_archive_events order by form,id desc)e
 join public.stayb_monthly_admissions a on a.id=e.form  ),'[]'::jsonb);
end$$;
create function public.stayb_archive_monthly(p_form uuid,p_archive boolean,p_confirm boolean,p_version bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare a public.stayb_monthly_admissions%rowtype; last_event nivaops_review.monthly_archive_events%rowtype; phone_key text;
begin
 if auth.uid() is null or public.is_org_owner('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is not true or p_confirm is not true or p_archive is null
 then raise exception 'Confirmed owner action required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_form::text,0));
 select * into strict a from public.stayb_monthly_admissions where id=p_form and submitted_at is not null for update;
 select * into last_event from nivaops_review.monthly_archive_events where form=p_form order by id desc limit 1;
 if coalesce(last_event.archived,false)=p_archive or coalesce(last_event.id,0) is distinct from p_version then raise exception 'Admission changed. Refresh.'; end if;
 phone_key:=public.stay_phone_key(a.phone);
 if p_archive and (a.linked_stay_id is not null or a.linked_at is not null or a.linked_id_attached
 or coalesce(phone_key,'')!~'^[0-9]{7,15}$'
 or coalesce(a.intake->>'room','') not in ('','Not assigned')
 or coalesce(a.intake->>'bed','') not in ('','Not assigned')
 or a.intake ?| array['bedId','bookingId','tenantId','occupancyId','paymentId']
 or exists(select from public.tenants t where t.id=a.id or public.stay_phone_key(t.phone)=phone_key)
 or exists(select from public.bookings b where b.id=a.id or public.stay_phone_key(b.phone)=phone_key)
 or exists(select from public.occupancies o where a.id in(o.id,o.tenant_id,o.booking_id))
 or exists(select from public.payment_records p where a.id in(p.id,p.tenant_id,p.occupancy_id))
 or exists(select from public.income_records i where i.tenant_id=a.id))
 then raise exception 'Linked or assigned form. Archive blocked.';end if;
 insert into nivaops_review.monthly_archive_events(form,archived,actor) values(a.id,p_archive,auth.uid());
 return true;
end$$;
revoke all on function public.stayb_form_visible(uuid),public.stayb_archived_forms(),public.stayb_archive_monthly(uuid,boolean,boolean,bigint) from public,anon,service_role;
grant execute on function public.stayb_form_visible(uuid),public.stayb_archived_forms(),public.stayb_archive_monthly(uuid,boolean,boolean,bigint) to authenticated;
