-- Delete only the selected open StayB follow-up. Creating this function does not delete any data.
create function public.stayb_delete_followup(p_followup_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  stayb_org constant uuid := 'd58a3cb8-9b68-4947-b743-0da9f0e27a41';
begin
  if not coalesce(public.is_org_owner_or_manager(stayb_org),false) then
    raise exception using message='Manager access required', errcode='42501';
  end if;
  delete from public.stayb_followups as f
  where f.id=p_followup_id and f.organization_id=stayb_org and f.status in ('waiting','offered');
  return found;
end;
$$;
revoke all on function public.stayb_delete_followup(uuid) from public, anon, authenticated, service_role;
grant execute on function public.stayb_delete_followup(uuid) to authenticated;
