import assert from 'node:assert/strict';
import fs from 'node:fs';
import { billsForMonth, unpaidTotal } from '../src/utils/upcomingBills.js';

// Install @electric-sql/pglite outside this project and pass its entry path.
const { PGlite } = await import(process.env.PGLITE_ENTRY ?? '@electric-sql/pglite');
const db = new PGlite();
const org = '10000000-0000-0000-0000-000000000001';
const org2 = '10000000-0000-0000-0000-000000000002';
const stayb = '20000000-0000-0000-0000-000000000001';
const elite = '20000000-0000-0000-0000-000000000002';
const unrelated = '20000000-0000-0000-0000-000000000003';
const owner = '30000000-0000-0000-0000-000000000001';
const stranger = '30000000-0000-0000-0000-000000000002';
const staff = '30000000-0000-0000-0000-000000000003';
const recurring = '40000000-0000-0000-0000-000000000001';
const building = '40000000-0000-0000-0000-000000000002';
const oneTime = '40000000-0000-0000-0000-000000000003';
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''test.user_id'', true),'''')::uuid';
    create table organizations (id uuid primary key);
    create table properties (id uuid primary key, organization_id uuid not null references organizations, is_demo boolean not null default false);
    create table memberships (organization_id uuid references organizations, user_id uuid, role text);
    create table expenses (id uuid primary key default gen_random_uuid(), property_id uuid not null references properties,
      organization_id uuid references organizations, category text, amount numeric(12,2), description text, expense_date date);
    create function public.is_org_member(org uuid) returns boolean language sql stable security definer
      as 'select exists(select 1 from public.memberships where organization_id=org and user_id=auth.uid())';
    insert into organizations values ('${org}'), ('${org2}');
    insert into properties values ('${stayb}','${org}',false), ('${elite}','${org}',false), ('${unrelated}','${org2}',false);
    insert into memberships values ('${org}','${owner}','owner'), ('${org2}','${stranger}','owner'), ('${org}','${staff}','staff');
    insert into expenses (property_id,organization_id,category,amount,expense_date) values ('${elite}','${org}','food',50,'2026-02-27');
  `);
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261206074000_upcoming_payments.sql', import.meta.url), 'utf8'));
  const role = async user => db.exec(`reset role; set test.user_id='${user}'; set role authenticated;`);
  await role(owner);
  const add = (id, property, shared, label, due, monthly) => db.query(
    'select create_upcoming_bill($1,$2,$3,$4,$5,$6,$7,$8,$9) id',
    [id,org,property,shared,label,'building_rent',100,due,monthly]);
  const pay = (id, due, paid, amount) => db.query('select record_upcoming_bill_payment($1,$2,$3,$4) id',[id,due,paid,amount]);
  assert.equal((await add(recurring,null,true,'Kitchen','2026-01-31',true)).rows[0].id, recurring);
  assert.equal((await add(recurring,null,true,'Kitchen','2026-01-31',true)).rows[0].id, recurring);
  await assert.rejects(() => add(recurring,null,true,'Different','2026-01-31',true), /already been used/);
  await add(building,elite,false,'Elite rent','2026-02-28',false);
  await add(oneTime,null,true,'Breakfast','2040-01-01',false);
  await db.query('select end_upcoming_bill($1,$2)',[oneTime,'2040-01-01']);
  await assert.rejects(() => add('40000000-0000-0000-0000-000000000004',unrelated,false,'Other','2026-02-28',false), /workspace/);
  await assert.rejects(() => pay(recurring,'2026-02-27','2026-02-27',100), /Invalid bill occurrence/);
  await assert.rejects(() => pay(recurring,'2026-02-28','2026-02-27',0), /valid amount/);
  const [first, second] = await Promise.all([pay(recurring,'2026-02-28','2026-02-27',100),pay(recurring,'2026-02-28','2026-02-27',100)]);
  assert.equal(first.rows[0].id, second.rows[0].id);
  await assert.rejects(() => pay(recurring,'2026-02-28','2026-02-27',900), /already marked paid/);
  await assert.rejects(() => pay(building,'2026-03-28','2026-02-27',130), /Invalid bill occurrence/);
  await pay(building,'2026-02-28','2026-02-27',130);
  await assert.rejects(() => pay(oneTime,'2040-01-01','2026-02-27',30), /Invalid bill occurrence/);
  await db.exec('reset role');
  const counts = (await db.query(`select count(*)::int records,sum(amount)::int total,
    sum(amount) filter(where is_shared)::int shared, sum(amount) filter(where not is_shared)::int property from expenses`)).rows[0];
  assert.deepEqual(counts, {records:3,total:280,shared:100,property:180});
  await assert.rejects(() => db.query('delete from expenses where id=$1',[first.rows[0].id]), /foreign key/);
  await role(stranger);
  assert.equal((await db.query('select count(*)::int n from upcoming_bills')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from upcoming_bill_payments')).rows[0].n,0);
  await assert.rejects(() => pay(recurring,'2026-02-28','2026-02-27',100), /Bill unavailable/);
  await role(staff);
  assert.equal((await db.query('select count(*)::int n from upcoming_bill_payments')).rows[0].n,2);
  await assert.rejects(() => pay(recurring,'2026-03-31','2026-02-27',100), /Bill unavailable/);
  await assert.rejects(() => db.query('delete from upcoming_bill_payments'), /permission denied/);
  const fixture = [{id:recurring, is_shared:true, monthly:true, amount:100, label:'Kitchen', property_id:stayb, first_due:'2026-01-31',
    upcoming_bill_payments:[{due_on:'2026-02-28',amount:100}]},
  {id:building, is_shared:false, monthly:false, amount:130, label:'Elite', property_id:elite, first_due:'2026-02-28'}];
  assert.equal(billsForMonth(fixture,'2026-02',null).length,2);
  assert.equal(unpaidTotal(billsForMonth(fixture,'2026-02')),130);
  assert.equal(billsForMonth(fixture,'2026-02',stayb).length,0);
  assert.equal(billsForMonth(fixture,'2026-02',elite).length,1);
  assert.equal(billsForMonth(fixture,'2026-03')[0].due,'2026-03-31');
  await db.exec(`reset role;
    create role service_role;
    create schema nivaops_review;
    create table nivaops_review.period_events(org uuid,ym text,closed boolean,seq bigint);
    create function public.log_bill_event() returns trigger language plpgsql as $$begin return null; end$$;
    create function public.finance_allowed(uuid,text) returns boolean language sql as $$select true$$;`);
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261217000700_service_costs.sql',import.meta.url),'utf8'));
  await role(owner);
  const key=crypto.randomUUID();
  await db.query("select schedule_cost($1,$2,$3,false,'Meter','electricity',101.01,'2026-03-31',false,1,2)",[key,org,elite]);
  const instalment=(amount,left)=>db.query("select pay_cost($1,'2026-03-31','2026-03-20',$2,$3)",[key,amount,left]);
  await instalment(40,101.01);
  await assert.rejects(instalment(40,101.01),/Balance changed/);
  await assert.rejects(instalment(62,61.01),/Balance changed/);
  await instalment(61.01,61.01);
  await db.exec('reset role');
  const cost=async month=>(await db.query("select nivaops_review.service_costs($1,$2) v",[org,month])).rows[0].v.find(b=>b.id===key).amount;
  assert.equal(await cost('2026-01-01'),50.51);
  assert.equal(await cost('2026-02-01'),50.50);
  fixture[0].upcoming_bill_payments[0].amount=40;
  assert.equal(unpaidTotal(billsForMonth(fixture,'2026-02')),190);
  const {periodTotals}=await import('../src/utils/periodTotals.js');
  const report=periodTotals({properties:[],cash:[],expenses:[{amount:100,opening:'Nov'},{amount:40,scheduled:true},{amount:20}],accruals:[{amount:75}]},[],true);
  assert.equal(report.running,95);
  assert.equal(report.cashCosts,60);
  assert.equal(report.outflow,160);
  await db.exec('alter table expenses add column reversed_at timestamptz');
  for(const file of ['20261217000800_electricity_estimates','20261217000900_supplier_estimates']){
    await db.exec(fs.readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
  }
  const plans=(await db.query(`insert into nivaops_review.supplier_plans(organization_id,label,starts,amount)
    values ($1,'Groceries','2026-02-01',67500),($1,'Chicken','2026-02-01',32000) returning id`,[org])).rows;
  const readCosts=async month=>(await db.query('select nivaops_review.service_costs($1,$2) costs',[org,month])).rows[0].costs.filter(c=>c.category==='food');
  assert.equal((await readCosts('2026-01-01')).length,0);
  assert.equal((await readCosts('2026-02-01')).length,2);
  await role(owner);
  const actual=crypto.randomUUID();
  const invoice=(id,plan=plans[0].id)=>db.query("select record_supplier_bill($1,$2,'2026-02-01','2026-03-05',70000,$3)",[org,plan,id]);
  await invoice(actual);
  await invoice(actual);
  await assert.rejects(invoice(crypto.randomUUID()),/already recorded/);
  await db.query("select pay_cost($1,'2026-03-05','2026-03-05',30000,70000)",[actual]);
  await db.exec('reset role');
  const costs=await readCosts('2026-02-01');
  assert.deepEqual(costs.map(c=>c.amount).sort(),[32000,70000]);
  assert.equal(costs.find(c=>c.estimated).amount,32000);
  assert.equal((await readCosts('2026-03-01')).filter(c=>c.estimated).length,2);
  await role(owner);
  await db.query("select pay_cost($1,'2026-03-05','2026-03-06',40000,40000)",[actual]);
  await invoice(crypto.randomUUID(),plans[1].id);
  await db.exec('reset role');
  assert.equal((await readCosts('2026-02-01')).filter(c=>c.estimated).length,0);
  console.log('Upcoming Payments: secured access, month-end dates, retries, linked expense and combined totals passed.');
} finally { await db.close(); }
