-- Reuse the existing admission/payment RPCs in one transaction; no file bytes are copied.
create function public.admit_monthly_form(p_request uuid,p_input jsonb,p_receipt jsonb default null,p_previous uuid default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare company uuid;
declare source_phone text;
declare stay jsonb;
declare path text;
declare tenant_property uuid := (p_input->>'propertyId')::uuid;
declare stayb constant uuid := 'd58a3cb8-9b68-4947-b743-0da9f0e27a41';
begin
 select organization_id into company from public.properties where id=tenant_property;
 if auth.uid() is null or company is distinct from stayb or public.is_org_owner_or_manager(company) is not true
 then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 select a.phone into source_phone from public.stayb_monthly_admissions a where a.id=p_request and a.submitted_at is not null;
 if not found or public.stay_phone_key(source_phone) is distinct from public.stay_phone_key(p_input->>'phone')
 then raise exception 'The admission phone does not match this tenant. Review the submitted form.'; end if;
 if p_receipt is not null then
  stay:=public.admit_tenant_with_receipt(p_request,p_input,p_receipt,p_previous);
 elsif p_previous is not null then
  stay:=public.readmit_tenant(p_request,p_input,p_previous);
 else
  stay:=public.admit_tenant(p_request,p_input);
 end if;
 update public.tenants set id_photo_url=coalesce(id_photo_url,stayb::text||'/monthly-id/'||p_request::text)
  where id=p_request and organization_id=stayb and public.stay_phone_key(phone)=public.stay_phone_key(source_phone)
  returning id_photo_url into path;
 if not found then raise exception 'Could not link the admission. Review the tenant and retry.'; end if;
 return jsonb_set(stay,'{tenant,id_photo_url}',to_jsonb(path),true);
end $$;
revoke all on function public.admit_monthly_form(uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.admit_monthly_form(uuid,jsonb,jsonb,uuid) to authenticated;
