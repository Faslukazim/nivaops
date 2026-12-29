import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const exec=sql=>db.exec(sql);
const id=()=>crypto.randomUUID();
const company='d58a3cb8-9b68-4947-b743-0da9f0e27a41', owner=id(), manager=id(), prop=id(), room=id();
const root='supabase/migrations/';
const read=name=>readFileSync(root+name,'utf8');
const def=(filename,name)=>{
 const s=read(filename),i=s.search(new RegExp('create (?:or replace )?function public\\.'+name+'\\(', 'i'));
 assert.ok(i>=0,name); const rest=s.slice(i),delim=rest.match(/\bas\s+(\$\w*\$)/i)[1];
 return rest.slice(0,rest.indexOf(delim,rest.indexOf(delim)+delim.length)+delim.length)+';';
};
const correction='20261224111741_stayb_dec24_verified_workflows.sql';
const bridge='20261225051131_stayb_verified_rent_cycle_bridge_receipt.sql';
const migration='20261229014821_stayb_rent_due_days_30.sql';
try {
 await exec(`create role anon; create role authenticated; create schema auth; create schema nivaops_review;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
 grant usage on schema auth to anon,authenticated;
 create table organizations(id uuid primary key);
 create table memberships(organization_id uuid,user_id uuid,role text);
 create table properties(id uuid primary key,organization_id uuid,status text,is_demo boolean);
 create table rooms(id uuid primary key,property_id uuid,status text);
 create table beds(id uuid primary key,room_id uuid,status text);
 create table tenants(id uuid primary key,organization_id uuid,name text,phone text,status text,join_date date);
 create table occupancies(id uuid primary key,tenant_id uuid,property_id uuid,bed_id uuid,status text,start_date date,end_date date,monthly_rent numeric,rent_due_day integer constraint occupancies_rent_due_day_check check(rent_due_day between 1 and 28),notice_end_date date,previous_stay_id uuid,deposit_amount numeric,admission_fee numeric,move_in_collection numeric,correction_reason text,deposit_status text,extension_from date,extension_no_food boolean,extension_daily_rate smallint,checkout_summary jsonb,notice_deposit_action text,deposit_settled_at timestamptz);
 create table payment_records(id uuid primary key default gen_random_uuid(),occupancy_id uuid,tenant_id uuid,property_id uuid,month text,due_day int,status text,paid_at timestamptz,amount_collected numeric,partial_total numeric default 0,receipt_method text,amount numeric,installments jsonb default '[]',payment_link text,payment_link_id text,deduction_reason text,receipt_reference text,unique(occupancy_id,month));
 create table bookings(id uuid primary key,organization_id uuid,property_id uuid,room_id uuid,bed_id uuid,name text,phone text,expected_join_date date,advance_amount numeric,status text,move_in_terms jsonb);
 create table stayb_short_stays(bed_id uuid,property_id uuid,checked_out_at timestamptz);
 create table income_records(id uuid primary key default gen_random_uuid(),organization_id uuid,property_id uuid,tenant_id uuid,type text,category text,amount numeric,date date,name text,note text,short_stay_receipt_method text,short_stay_receipt_reference text,reversed_at timestamptz);
 create table expenses(property_id uuid,category text,amount numeric,expense_date date,is_shared boolean,refund_stay uuid,payment_method text,payment_reference text);
 create table nivaops_review.period_events(org uuid,ym text,seq int,closed boolean);
 create function nivaops_review.money_owner(p_company uuid) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.memberships m where m.organization_id=p_company and m.user_id=auth.uid() and m.role='owner')$$;
 create function public.is_property_member(p uuid) returns boolean language sql stable as $$select exists(select 1 from public.properties pr join public.memberships m on m.organization_id=pr.organization_id where pr.id=p and m.user_id=auth.uid())$$;
 create function public.stay_phone_key(text) returns text language sql as $$select $1$$;
 create function public.find_stays_by_phone(uuid,text) returns table(stay_id uuid,current_stay boolean) language sql as $$select null::uuid,false where false$$;
 insert into organizations values('${company}'); insert into memberships values('${company}','${owner}','owner'),('${company}','${manager}','manager');
 insert into properties values('${prop}','${company}','active',false);insert into rooms values('${room}','${prop}','active');`);
 const c=read(correction),b=read(bridge);
 await exec(c.slice(c.indexOf('create table nivaops_review.rent_cycle_adjustments'),c.indexOf('create or replace function public.stayb_correct_verified_rent_cycle')));
 await exec(b.slice(b.indexOf('create table nivaops_review.rent_cycle_bridge_settlements'),b.indexOf('create function public.stayb_settle_verified_rent_cycle')));
 for(const [file,name] of [
 ['20261225042905_stayb_atomic_checkout_renewal_settlement.sql','checkout_stay'],
 ['20261219000200_stay_safety.sql','edit_current_stay'],
 ['20261222045540_stayb_monthly_priority_short_moves.sql','save_booking_with_advance'],
 ['20261214065040_save_future_booking.sql','save_future_booking'],
 [correction,'stayb_correct_verified_rent_cycle'],[bridge,'stayb_settle_verified_rent_cycle']]) await exec(def(file,name));
 await exec("revoke all on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) from public,anon;grant execute on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) to authenticated;revoke all on function public.stayb_settle_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text,text,numeric,date,text,text,text) from public,anon;grant execute on function public.stayb_settle_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text,text,numeric,date,text,text,text) to authenticated;");
 const acl=()=>q("select proname,proacl::text,prosecdef,proconfig::text from pg_proc where proname in ('checkout_stay','edit_current_stay','save_booking_with_advance','save_future_booking','stayb_correct_verified_rent_cycle','stayb_settle_verified_rent_cycle') order by proname");
 const beforeAcl=await acl();
 await exec(`insert into occupancies(id,rent_due_day) values('${id()}',28)`);
 const beforeRows=await q('select * from occupancies');
 await exec(read(migration));
 assert.deepEqual(await acl(),beforeAcl);assert.deepEqual(await q('select * from occupancies'),beforeRows);
 for(const day of [29,30])await q('insert into occupancies(id,rent_due_day) values($1,$2)',[id(),day]);
 for(const day of [0,31])await assert.rejects(()=>q('insert into occupancies(id,rent_due_day) values($1,$2)',[id(),day]),/check constraint/);
 await q("select set_config('fixture.uid',$1,false)",[owner]);
 const book=async(day,withAdvance)=>{const bed=id(),booking=id();await q("insert into beds values($1,$2,'available')",[bed,room]);
  const sql=withAdvance?"select move_in_terms from save_booking_with_advance($1,null,$2,$3,current_date+2,'Fixture','9000000000',7500,500,500,$4,0,0)":"select move_in_terms from save_future_booking($1,null,$2,$3,current_date+2,'Fixture','9000000000',7500,500,500,$4)";
  return q(sql,[booking,room,bed,day]);};
 for(const day of [29,30])for(const withAdvance of [true,false])assert.equal((await book(day,withAdvance))[0].move_in_terms.rentDueDay,day);
 await assert.rejects(()=>book(31,true),/due day/);
 const resident=id(), stay=id(), bed=id(), bill=id();
 await q("insert into tenants values($1,$2,'Fixture','9000000000','active','2026-10-01')",[resident,company]);
 await q("insert into beds values($1,$2,'occupied')",[bed,room]);
 await q("insert into occupancies(id,tenant_id,property_id,bed_id,status,start_date,monthly_rent,rent_due_day,deposit_amount,admission_fee,deposit_status) values($1,$2,$3,$4,'active','2026-10-01',7500,24,500,500,'held')",[stay,resident,prop,bed]);
 const update=day=>q('select edit_current_stay($1,$2,$3,$4,$5)',[stay,resident,bed,{name:'Fixture',phone:'9000000000'},{rent_due_day:day}]);
 await update(29);await update(30);await assert.rejects(()=>update(31),/Review tenant details/);await update(24);
 // Freeze time only in these isolated test copies to cover non-leap and leap February.
 const freeze=async date=>{
  for(const name of ['stayb_correct_verified_rent_cycle','stayb_settle_verified_rent_cycle','checkout_stay']){
   let sql=(await q(`select pg_get_functiondef(oid) as def from pg_proc where proname=$1`,[name]))[0].def;
   sql=sql.replaceAll("(now() at time zone 'Asia/Kolkata')::date",`date '${date}'`);
   await exec(sql+';');
  }
 };
 const resetFrozen=async()=>{for(const name of ['stayb_correct_verified_rent_cycle','stayb_settle_verified_rent_cycle','checkout_stay'])await exec(def(migration,name));};
 const receipt='2026-12-01T00:00:00Z';
 await q("insert into payment_records(id,occupancy_id,tenant_id,property_id,month,due_day,status,paid_at,amount_collected,receipt_method,amount) values($1,$2,$3,$4,'2027-02',29,'paid',$5,7500,'UPI',7500)",[bill,stay,resident,prop,receipt]);
 await update(29);await freeze('2027-02-28');
 const args=[id(),stay,bill,29,30,'2027-02-28','2027-03-30',receipt,'Verified sample receipt and coverage','not_required',0,null,null,null,null];
 const settle=v=>q('select stayb_settle_verified_rent_cycle($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) as result',v);
 const paidBefore=await q('select * from payment_records');
 await q("select set_config('fixture.uid',$1,false)",[manager]);await assert.rejects(()=>settle(args),/owner review required/);
 await q("select set_config('fixture.uid',$1,false)",[owner]);await assert.rejects(()=>settle([...args.slice(0,9),'received',250,'2026-12-01','UPI','TEST',null]),/matching dates require no extra/);
 let result=(await settle(args))[0].result;assert.equal(result.new_day,30);assert.equal(result.quote,0);assert.equal(result.extra,0);assert.equal((await settle(args))[0].result.repeat,true);
 assert.deepEqual(await q('select * from payment_records'),paidBefore);assert.equal((await q('select count(*)::int n from income_records'))[0].n,0);
 // Checkout an untouched Feb renewal for a 30th-day tenant on its effective 28th.
 await resetFrozen(); await freeze('2027-03-02');
 await q("update payment_records set status='unpaid',paid_at=null,amount_collected=null,receipt_method=null,due_day=30 where id=$1",[bill]);
 await q("select checkout_stay($1,$2,date '2027-03-02','later',date '2027-02-28',false,500,'UPI','TEST',null,null,7500,500)",[stay,resident]);
 assert.equal((await q('select status,amount_collected from payment_records where id=$1',[bill]))[0].amount_collected,'500');
 assert.equal((await q('select status from occupancies where id=$1',[stay]))[0].status,'ended');
 console.log('PASS: range/constraints, migration guards, permissions unchanged, future booking and edit 29/30, February zero bridge, receipt unchanged, clipped checkout.');
} finally{await db.close();}
