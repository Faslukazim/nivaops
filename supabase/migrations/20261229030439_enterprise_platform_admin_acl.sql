-- Restrict legacy platform administration to the existing configured platform administrator.
-- No data changes; preserve all intended admin operations and signatures.
set local lock_timeout='4s';
do $guard$ begin
 if md5(pg_get_functiondef('public.admin_approve_org(uuid)'::regprocedure)) is distinct from 'c3e2983fafffb79caa01e29df8b2b9f4' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_approve_org(uuid, text)'::regprocedure)) is distinct from '00c44fb7d5f8023156ae07708be95bb5' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_list_orgs()'::regprocedure)) is distinct from '93359535ba90164913196d34ea171db1' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_reject_org(uuid)'::regprocedure)) is distinct from 'dc4a829238144b800bef39ac9706f2f3' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_set_banned(uuid, boolean)'::regprocedure)) is distinct from '4cd4f9d61f478b4fe7f2e1548d4c338b' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_set_plan(uuid, text)'::regprocedure)) is distinct from '0bbfe5426af25b2fce4fae02107d847e' then raise exception 'Platform admin dependency changed; review before release';end if;
 if md5(pg_get_functiondef('public.admin_update_user_email(uuid, text)'::regprocedure)) is distinct from '997558fad3d84f732bfa31804314c0c3' then raise exception 'Platform admin dependency changed; review before release';end if;
end $guard$;

CREATE OR REPLACE FUNCTION public.admin_approve_org(p_org_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is distinct from '06d41f5f-07c6-4922-9456-3e935eef72e7' then
    raise exception 'not authorized';
  end if;
  update public.organizations set approved = true where id = p_org_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_approve_org(p_org_id uuid, p_plan text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin_id uuid := '06d41f5f-07c6-4922-9456-3e935eef72e7';
begin
  if auth.uid() is distinct from v_admin_id then
    raise exception 'Unauthorized';
  end if;
  update public.organizations
  set
    approved = true,
    plan = coalesce(p_plan, plan)
  where id = p_org_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_orgs()
 RETURNS TABLE(org_id uuid, org_name text, approved boolean, banned boolean, plan text, owner_id uuid, owner_email text, last_login timestamp with time zone, org_created_at timestamp with time zone, property_count bigint, tenant_count bigint, bed_count bigint, auth_provider text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with primary_owner as (
    select distinct on (m.organization_id)
      m.organization_id, m.user_id
    from public.memberships m
    where m.role = 'owner'
    order by m.organization_id, m.created_at asc
  )
  select
    o.id,
    o.name,
    o.approved,
    (u.banned_until is not null and u.banned_until > now()),
    o.plan,
    po.user_id,
    u.email::text,
    u.last_sign_in_at,
    o.created_at,
    count(distinct p.id),
    count(distinct t.id),
    count(distinct b.id),
    coalesce((u.raw_app_meta_data->>'provider'), 'email')
  from public.organizations o
  join primary_owner po on po.organization_id = o.id
  join auth.users u on u.id = po.user_id
  left join public.properties p on p.organization_id = o.id
  left join public.tenants t on t.property_id = p.id and t.status = 'active'
  left join public.occupancies oc on oc.tenant_id = t.id and oc.status = 'active'
  left join public.beds b on b.id = oc.bed_id
  where auth.uid() = '06d41f5f-07c6-4922-9456-3e935eef72e7'::uuid
  group by o.id, o.name, o.approved, u.banned_until, o.plan, po.user_id,
           u.email, u.last_sign_in_at, o.created_at, u.raw_app_meta_data
  order by o.approved asc, o.created_at desc;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reject_org(p_org_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is distinct from '06d41f5f-07c6-4922-9456-3e935eef72e7' then
    raise exception 'not authorized';
  end if;
  delete from public.organizations where id = p_org_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_banned(p_user_id uuid, p_banned boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is distinct from '06d41f5f-07c6-4922-9456-3e935eef72e7' then
    raise exception 'not authorized';
  end if;
  update auth.users
  set banned_until = case when p_banned then '2099-01-01'::timestamptz else null end
  where id = p_user_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_plan(p_org_id uuid, p_plan text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin_id uuid := '06d41f5f-07c6-4922-9456-3e935eef72e7';
begin
  if auth.uid() is distinct from v_admin_id then
    raise exception 'Unauthorized';
  end if;
  update public.organizations set plan = p_plan where id = p_org_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_update_user_email(p_user_id uuid, p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  if auth.uid() is distinct from '06d41f5f-07c6-4922-9456-3e935eef72e7'::uuid then raise exception 'Not authorized'; end if;
  -- Update auth.users, also fixing any NULL string fields that cause login errors
  UPDATE auth.users SET
    email = p_email,
    email_confirmed_at = COALESCE(email_confirmed_at, now()),
    email_change = COALESCE(email_change, ''),
    email_change_token_new = COALESCE(email_change_token_new, ''),
    email_change_token_current = COALESCE(email_change_token_current, ''),
    updated_at = now()
  WHERE id = p_user_id;

  -- Update auth.identities identity_data
  UPDATE auth.identities SET
    identity_data = jsonb_set(identity_data, '{email}', to_jsonb(p_email))
  WHERE user_id = p_user_id AND provider = 'email';
END;
$function$;

revoke execute on function public.admin_approve_org(uuid) from public,anon;
grant execute on function public.admin_approve_org(uuid) to authenticated;
revoke execute on function public.admin_approve_org(uuid, text) from public,anon;
grant execute on function public.admin_approve_org(uuid, text) to authenticated;
revoke execute on function public.admin_list_orgs() from public,anon;
grant execute on function public.admin_list_orgs() to authenticated;
revoke execute on function public.admin_reject_org(uuid) from public,anon;
grant execute on function public.admin_reject_org(uuid) to authenticated;
revoke execute on function public.admin_set_banned(uuid, boolean) from public,anon;
grant execute on function public.admin_set_banned(uuid, boolean) to authenticated;
revoke execute on function public.admin_set_plan(uuid, text) from public,anon;
grant execute on function public.admin_set_plan(uuid, text) to authenticated;
revoke execute on function public.admin_update_user_email(uuid, text) from public,anon;
grant execute on function public.admin_update_user_email(uuid, text) to authenticated;
