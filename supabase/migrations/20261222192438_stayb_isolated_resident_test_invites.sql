-- Isolated, expiring owner test profiles; never linked to physical inventory or finance.
create table stayb_admission_private.resident_portal_test_passes(
 digest bytea primary key,
 display_name text not null check (length(btrim(display_name)) between 2 and 100),
 issued_at timestamptz not null default now(),
 expires timestamptz not null check (expires>issued_at)
);
alter table stayb_admission_private.resident_portal_test_passes enable row level security;
revoke all on stayb_admission_private.resident_portal_test_passes from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.stayb_resident_home(pass text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare resident jsonb;
begin
 if coalesce(pass,'') !~ '^[a-f0-9]{64}$' then raise exception 'Access expired or invalid';end if;
 select jsonb_build_object('name',r.name,'building',r.building,'room',r.room,'bed',b.bed_number,'joined',r.start_date,'food',r.included)
 into resident
 from stayb_admission_private.resident_portal_passes rp
 join public.stayb_roster r on r.stay=rp.stay
 join public.occupancies o on o.id=r.stay
 join public.beds b on b.id=o.bed_id and b.room_id=o.room_id
 where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now()
 and r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date);
 if resident is null then
   select jsonb_build_object('name',t.display_name,'building','StayB · Test','room','Demo S4','bed','1','joined',(t.issued_at at time zone 'Asia/Kolkata')::date,'food',false,'test',true)
   into resident from stayb_admission_private.resident_portal_test_passes t
   where t.digest=sha256(convert_to(pass,'UTF8')) and t.expires>now();
 end if;
 if resident is null then raise exception 'Access expired or invalid';end if;
 return resident;
end $function$;
