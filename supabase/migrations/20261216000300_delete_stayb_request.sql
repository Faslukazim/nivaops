create function public.delete_stayb_request(request_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not exists (
    select from public.memberships where user_id=auth.uid()
      and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
      and role::text in ('owner','manager')
  ) then raise exception 'Manager access required'; end if;
  delete from public.stayb_requests r
  where r.id=request_id and not r.closed
    and r.property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
    and not exists (select from public.bookings where id=r.id)
    and not exists (select from public.tenants where id=r.id);
  return found;
end $$;
revoke all on function public.delete_stayb_request(uuid) from public,anon;
grant execute on function public.delete_stayb_request(uuid) to authenticated;
