-- Synthetic data only. Run against staging inside one session.
begin;
do $$ declare a uuid; b uuid; c uuid; d uuid; e uuid; f uuid; u uuid:=gen_random_uuid(); x public.bookings; y uuid:=gen_random_uuid(); j date:=current_date+6;
begin
insert into auth.users(id) values(u);
insert into organizations(name) values ('Fictional QA') returning id into a;
insert into memberships(organization_id,user_id,role) values(a,u,'owner');
insert into properties(organization_id,name) values (a,'QA') returning id into b;
insert into rooms(property_id,room_number) values (b,'QA1') returning id into c;
insert into rooms(property_id,room_number) values (b,'QA2') returning id into f;
insert into beds(room_id,bed_number) values(c,'1') returning id into d;
insert into beds(room_id,bed_number) values(f,'2') returning id into e;
perform set_config('request.jwt.claim.sub',u::text,true);
set local role authenticated;
x:=public.save_booking_with_advance(y,null,c,d,(now() at time zone 'Asia/Kolkata')::date,'Fixture','',7500,500,500,20,0,1000);
if x.advance_amount<>1000 or x.status<>'pending' then raise exception 'initial'; end if;
x:=public.save_booking_with_advance(y,d,c,d,j,'Fixture','',7500,500,500,20,1000,3000);
if x.advance_amount<>4000 or jsonb_array_length(x.advance_history)<>2 or x.advance_history->1->>'amount'<>'3000' then raise exception 'history'; end if;
begin
perform public.save_booking_with_advance(y,d,c,d,j,'Fixture','',7500,500,500,20,1000,3000);
raise exception 'duplicate advance allowed';
exception when others then if sqlerrm not like 'Advance changed%' then raise;end if;end;
begin
perform public.save_booking_with_advance(y,d,c,d,j,'Fixture','',7500,500,500,20,4000,4501);
raise exception 'excess allowed';
exception when others then if sqlerrm not like 'Enter a whole%' then raise;end if;end;
x:=public.save_booking_with_advance(y,d,c,d,j,'Fixture','',7500,500,500,20,4000,0);
if jsonb_array_length(x.advance_history)<>2 then raise exception 'extra receipt'; end if;
x:=public.save_future_booking(y,d,c,d,j+1,'Fixture','0000000000',7500,500,500,20);
if x.expected_join_date<>j+1 then raise exception 'date';end if;
begin
perform public.save_future_booking(y,d,f,e,current_date,'Fixture','0000000000',7500,500,500,20);
raise exception 'past allowed';
exception when others then if sqlerrm not like 'Reopen%' then raise;end if;end;
x:=public.save_future_booking(y,d,f,e,j,'Fixture','0000000000',7500,500,500,20);
if x.advance_amount<>4000 or x.status<>'pending' or x.room_id<>f or x.bed_id<>e or x.move_in_terms->>'monthlyRent'<>'7500'
or (select status from beds where id=d)<>'available' or (select status from beds where id=e)<>'reserved'
or exists(select from tenants where property_id=b) or exists(select from payment_records where property_id=b) then raise exception 'move failed';end if;
begin
perform public.save_future_booking(gen_random_uuid(),null,f,e,j,'Another','0000000000',7500,500,500,20);
raise exception 'duplicate allowed';
exception when others then if sqlerrm not like 'Bed unavailable%' then raise;end if;end;
end $$;
select 'passed' as result; rollback;
