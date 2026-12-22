set local lock_timeout='4s';

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('stayb-announcement-posters','stayb-announcement-posters',false,1048576,array['image/jpeg']);

create function stayb_admission_private.can_manage_announcement_poster(object_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select stayb_admission_private.is_manager()
  and object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/poster\.jpg$'
  and exists(select 1 from nivaops_review.stayb_announcement_drafts where id::text=split_part(object_name,'/',1))
$$;
revoke all on function stayb_admission_private.can_manage_announcement_poster(text) from public,anon;
grant execute on function stayb_admission_private.can_manage_announcement_poster(text) to authenticated;

create policy stayb_announcement_poster_read on storage.objects for select to authenticated
using (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_manage_announcement_poster(name));
create policy stayb_announcement_poster_insert on storage.objects for insert to authenticated
with check (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_manage_announcement_poster(name));
create policy stayb_announcement_poster_update on storage.objects for update to authenticated
using (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_manage_announcement_poster(name))
with check (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_manage_announcement_poster(name));
create policy stayb_announcement_poster_delete on storage.objects for delete to authenticated
using (bucket_id='stayb-announcement-posters' and stayb_admission_private.can_manage_announcement_poster(name));
