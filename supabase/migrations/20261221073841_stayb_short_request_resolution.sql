alter table public.stayb_requests
  add column short_stay_resolution text check (short_stay_resolution in ('confirmed','declined')),
  add column short_stay_resolved_at timestamptz;

create function stayb_admission_private.set_request_status(p_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not stayb_admission_private.is_manager() then raise exception 'Manager access required'; end if;
  if p_status is null or p_status not in ('confirmed','declined','open') then
    raise exception 'Choose a valid request status';
  end if;

  update public.stayb_requests
  set closed=(p_status<>'open'),
      short_stay_resolution=nullif(p_status,'open'),
      short_stay_resolved_at=case when p_status<>'open' then now() end
  where id=p_id
    and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
    and details->>'flow' in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5')
    and ((not closed and p_status<>'open') or (closed and short_stay_resolution is not null and p_status='open'));

  return found;
end
$$;
revoke all on function stayb_admission_private.set_request_status(uuid,text) from public, anon;
grant execute on function stayb_admission_private.set_request_status(uuid,text) to authenticated;

create function public.set_stayb_short_request_status(p_id uuid,p_status text)
returns boolean language sql security invoker set search_path='' as $$
  select stayb_admission_private.set_request_status(p_id,p_status);
$$;
revoke all on function public.set_stayb_short_request_status(uuid,text) from public, anon;
grant execute on function public.set_stayb_short_request_status(uuid,text) to authenticated;
