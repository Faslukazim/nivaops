set local lock_timeout='4s';
-- Keep Indian consent keys unchanged. International recipients must provide an
-- explicit country code and a plausible national-number length. This is format
-- validation, not proof of WhatsApp access; resident permission is still mandatory.
-- Calling codes and possible lengths from the app's libphonenumber-js metadata.
create function nivaops_review.stayb_announcement_phone_format(phone text)
returns boolean language sql immutable set search_path='' as $$
 select phone ~ '^[6-9][0-9]{9}$' or phone ~ '^[+]((43|49|98|290|352|598|683|690)[0-9]{4}|(27|31|43|47|49|61|64|82|98|247|290|352|358|386|500|598|676|677|678|682|685|686|688|690|852|971)[0-9]{5}|(27|31|39|40|43|46|48|49|53|61|63|64|82|95|98|247|252|298|299|352|355|358|359|375|376|381|386|421|508|595|597|598|672|681|685|687|688|689|690|852|880|971)[0-9]{6}|(1|27|31|39|43|44|46|48|49|53|61|62|64|84|86|90|95|98|220|230|231|238|239|241|243|245|246|248|252|254|263|265|267|269|291|297|352|353|354|355|358|359|372|375|381|385|386|421|423|501|503|507|592|595|597|598|599|670|673|674|675|676|677|678|679|680|683|685|688|690|691|692|852|853|880|886|960|961|965|967|968|971|972|974|975)[0-9]{7}|(20|27|31|32|36|39|43|45|46|47|48|49|51|53|55|57|60|61|62|63|64|65|66|81|82|84|86|92|95|213|216|222|223|224|226|227|228|230|231|232|233|235|236|237|241|243|250|252|253|254|257|258|264|266|267|268|350|352|353|355|356|357|358|359|370|371|372|373|374|375|376|377|378|381|382|383|385|386|387|389|502|503|504|505|506|507|509|591|593|595|598|599|670|675|686|689|850|852|853|855|856|880|886|961|962|963|964|965|967|968|970|971|972|973|974|975|976|977|993)[0-9]{8}|(20|27|31|32|33|34|36|39|40|41|43|44|46|48|49|51|55|56|60|61|62|63|64|66|81|82|84|86|92|93|94|95|211|212|213|218|220|221|224|231|233|237|240|242|243|244|245|249|250|251|252|254|255|256|258|260|261|262|263|264|265|268|351|352|353|354|355|358|359|375|376|377|380|381|382|383|385|387|420|421|423|508|590|591|593|594|595|596|598|681|689|852|855|856|880|886|962|963|964|966|967|968|970|971|972|974|976|992|994|995|996|998)[0-9]{9}|(1|7|20|27|30|31|39|43|44|46|48|49|52|53|54|55|56|57|58|60|61|62|63|64|65|66|81|82|84|86|90|92|95|98|225|229|230|234|243|254|263|267|352|353|358|372|375|378|380|381|383|420|506|507|593|595|598|685|850|855|856|880|886|960|964|966|970|971|972|976|977|996)[0-9]{10}|(30|31|39|43|49|54|55|56|57|62|63|64|65|81|82|86|92|234|352|358|375|381|383|420|501|502|503|504|507|593|595|598|679|852|886|971|972|974|977)[0-9]{11}|(30|39|41|43|46|49|61|62|63|64|81|82|86|90|92|234|358|359|381|383|420|598|971|972)[0-9]{12}|(43|49|62|63|64|66|81|82|90)[0-9]{13}|(7)[0-9]{14})$'
$$;
revoke all on function nivaops_review.stayb_announcement_phone_format(text) from public,anon,authenticated,service_role;
alter table nivaops_review.stayb_announcement_consent drop constraint stayb_announcement_consent_phone_check;
alter table nivaops_review.stayb_announcement_consent add constraint stayb_announcement_consent_phone_check check (nivaops_review.stayb_announcement_phone_format(phone));
create or replace function nivaops_review.stayb_announcement_roster()
returns table(stay uuid, name text, building text, scope text, room text, phone text, duplicate boolean, notice boolean, marketing boolean)
language sql stable set search_path='' as $$
 with raw as (
   select o.id stay,t.name,p.name building,
     case p.id when 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid then 'stayb' else 'elite' end scope,
     r.room_number room,regexp_replace(coalesce(t.phone,''),'[[:space:]().\-]','','g') digits
   from public.occupancies o join public.tenants t on o.tenant_id=t.id
   join public.properties p on p.id=o.property_id
   left join public.rooms r on r.id=o.room_id
   where p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
     and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
     and p.status='active' and not coalesce(p.is_demo,false) and o.status='active'
     and t.status='active' and t.organization_id=p.organization_id
     and o.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ), normalized as (
   select raw.*,case when digits ~ '^([+]91|91|0)?[6-9][0-9]{9}$' then right(digits,10) when nivaops_review.stayb_announcement_phone_format(digits) and left(digits,1)='+' then digits end mobile from raw
 ), counted as (
   select normalized.*,count(*) over(partition by mobile) multiple from normalized
 )
 select c.stay,c.name,c.building,c.scope,c.room,c.mobile,c.mobile is not null and c.multiple>1,
   case when c.mobile is not null and c.multiple=1 then s.notice end,
   case when c.mobile is not null and c.multiple=1 then s.marketing end
 from counted c left join nivaops_review.stayb_announcement_consent s on s.stay=c.stay and s.phone=c.mobile
$$;
