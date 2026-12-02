import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { todayInIndia, nextAnchor, rentState, paise } from '../src/manager/datesMoney.js';

const db = new PGlite();
const fromRepo = relative => new URL(relative, import.meta.url);
const read = relative => readFile(fromRepo(relative), 'utf8');
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const org = randomUUID();
const otherOrg = randomUUID();
const owner = randomUUID();
const manager = randomUUID();
const staff = randomUUID();
const outsider = randomUUID();
const site = randomUUID();
const second = randomUUID();
const foreignSite = randomUUID();
const room = randomUUID();
const beds = Array.from({ length: 8 }, randomUUID);
const authAs = async user => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
const clock = async date => db.exec(`create or replace function manager_ops.today() returns date
  language sql stable set search_path = '' as $$ select '${date}'::date $$`);
const invoke = async (action, payload, key = randomUUID(), organization = org) => (
  await rows('select public.manager_command($1,$2,$3,$4) as result',[organization,key,action,payload])
)[0].result;
const report = async (property, month) => (
  await rows('select public.manager_report($1,$2,$3) as report',[org,property,month])
)[0].report;
const listBills = async () => (
  await rows('select public.manager_bills($1,$2) as bills',[org,site])
)[0].bills;
const ledger = (kind, id) => rows('select * from public.manager_postings where kind=$1 and (bill_id=$2 or booking_id=$2 or occupancy_id=$2)', [kind,id]);
const payment = (amount, date, reference = 'Verified sample credit') => ({
  amount_paise: amount, method:'upi', reference, received_on:date,
});
const settings = {
  enabled: true, reconciled: true, advance_percent: 50, admission_paise:50000,
  deposit_paise:50000, notice_days:14, rent_defaults:{ '3-sharing':800000 },
};

try {
  await db.exec(await read('./fixtures/manager-upgrade.sql'));
  const legacyRoom = await read('../supabase/migrations/008_finance_schema_and_atomic_room_creation.sql');
  await db.exec(legacyRoom.slice(legacyRoom.indexOf('create or replace function public.create_room_with_beds'),legacyRoom.indexOf('grant execute on function public.create_room_with_beds')));
  for (const migration of (await readdir(fromRepo('../supabase/migrations/'))).filter(file => /^20261202090[0-5]00_/.test(file)).sort()) {
    await db.exec(await read('../supabase/migrations/' + migration));
  }

  await db.query("insert into public.organizations values ($1,'Synthetic operator',true),($2,'Synthetic external org',true)",[org,otherOrg]);
  await db.query("insert into public.memberships values ($1,$2,'owner'),($1,$3,'manager'),($1,$4,'staff'),($5,$6,'owner')",[org,owner,manager,staff,otherOrg,outsider]);
  await db.query("insert into public.properties values ($1,$2,'active'),($3,$2,'active'),($4,$5,'active')",[site,org,second,foreignSite,otherOrg]);
  await db.query("insert into public.rooms values ($1,$2,'A1','active')",[room,site]);
  for (const [index,bed] of beds.entries()) await db.query('insert into public.beds values ($1,$2,$3,$4)',[bed,room,String(index + 1),'available']);
  await authAs(owner);
  await clock('2026-12-30');
  const importKey = randomUUID();
  const imported = { reviewed:true,rows:[
    {kind:'stay',property_id:site,bed_id:beds[0],stay_key:'bridge',name:'Sample Bridge',phone:'9000000000',
      join_on:'2026-10-25',as_of:'2026-10-25',reference:'fixture-roster-1',rent_paise:750000,anchor_day:25,next_due_on:'2026-10-25'},
    {kind:'deposit',property_id:site,stay_key:'bridge',as_of:'2026-10-25',reference:'fixture-deposit-1',amount_paise:50000},
    {kind:'stay',property_id:site,bed_id:beds[1],stay_key:'arrears',name:'Sample Arrears',phone:'9000000001',
      join_on:'2026-11-01',as_of:'2026-11-01',reference:'fixture-roster-2',rent_paise:750000,anchor_day:1,next_due_on:'2026-12-01'},
    {kind:'rent',property_id:site,stay_key:'arrears',as_of:'2026-12-01',reference:'fixture-arrears',
      starts_on:'2026-11-01',ends_before:'2026-12-01',due_on:'2026-11-01',amount_paise:750000},
  ]};
  const importedResult = await invoke('import_opening',imported,importKey);
  assert.deepEqual(await invoke('import_opening',imported,importKey),importedResult);
  const [bridgeStay,,arrears] = importedResult.ids;
  await invoke('settings',settings);
  await authAs(manager);
  assert.equal((await invoke('room',{property_id:second,room_number:'B1',beds:2})).beds.length,2);
  await invoke('generate_rent',{property_id:site,through:'2026-11-25'});
  const first = (await listBills()).find(bill => bill.occupancy_id === bridgeStay && bill.starts_on === '2026-10-25');
  await invoke('collect_rent',{bill_id:first.id,...payment(750000,'2026-10-25')});

  const preview = (await rows('select public.manager_anchor_preview($1,$2,$3,$4,$5) as preview',[org,bridgeStay,'2026-11-25','2026-12-01',1]))[0].preview;
  assert.equal(preview.bridge_paise,150000);
  await invoke('change_anchor',{occupancy_id:bridgeStay,bridge_start:'2026-11-25',new_due_on:'2026-12-01',anchor_day:1,preview,reason:'Agreed billing change'});
  const bridge = (await listBills()).filter(row => row.occupancy_id === bridgeStay);
  assert.deepEqual(bridge.map(row => [row.starts_on,row.ends_before,row.charge_paise]),[
    ['2026-10-25','2026-11-25',750000],['2026-11-25','2026-12-01',150000],['2026-12-01','2027-01-01',750000],
  ]);
  assert.equal(bridge[0].id,first.id);
  assert.equal(bridge[0].outstanding_paise,0);
  console.log('PASS bridge preview, contiguous coverage and retained paid bill');

  await invoke('generate_rent',{property_id:site,through:'2027-01-01'});
  const arrearsBills = (await listBills()).filter(row => row.occupancy_id === arrears);
  const jan = arrearsBills.find(row => row.due_on === '2027-01-01');
  const dec = arrearsBills.find(row => row.due_on === '2026-12-01');
  assert.equal(rentState(jan,'2026-12-30'),'Due soon');
  const receipt = {bill_id:jan.id,...payment(750000,'2026-12-30','JAN sample')};
  const receiptKey = randomUUID();
  const saved = await invoke('collect_rent',receipt,receiptKey);
  assert.deepEqual(await invoke('collect_rent',receipt,receiptKey),saved);
  await assert.rejects(invoke('collect_rent',receipt),/already settled/);
  assert.equal((await listBills()).find(row => row.id === dec.id).outstanding_paise,750000);
  assert.equal((await ledger('rent_receipt',jan.id)).length,1);
  await assert.rejects(invoke('collect_rent',{...receipt,bill_id:dec.id}),/credit reference has already been recorded/);
  assert.equal((await report(site,'2026-12-01')).cash_in_paise,750000);
  assert.equal((await report(site,'2027-01-01')).cash_in_paise,0);
  console.log('PASS early bank credit, cross-month reminder and duplicate receipt protection');

  const booking = (await invoke('reserve',{
    property_id:site,bed_id:beds[2],name:'Sample Arrival',phone:'9000000002',join_on:'2027-01-01',
    rent_paise:750000,advance_paise:375000,...payment(375000,'2026-12-30','Advance sample'),
  })).id;
  await assert.rejects(invoke('reserve',{
    property_id:site,bed_id:beds[7],name:'Sample Rollback',phone:'9000000007',join_on:'2027-01-01',
    rent_paise:750000,advance_paise:375000,...payment(375000,'2027-01-01','Unverified future receipt'),
  }),/actual verified transaction date/);
  assert.equal((await rows('select id from public.bookings where bed_id=$1',[beds[7]])).length,0);
  assert.equal((await rows('select status from public.beds where id=$1',[beds[7]]))[0].status,'available');
  await assert.rejects(invoke('reserve',{
    property_id:site,bed_id:beds[2],name:'Sample Competition',phone:'9000000003',
    join_on:'2027-01-01',rent_paise:750000,advance_paise:0,
  }),/pending reservation/);
  await clock('2027-01-05');
  const arrival = {
    property_id:site,bed_id:beds[2],booking_id:booking,name:'Sample Arrival',phone:'9000000002',join_on:'2027-01-01',
    rent_paise:750000,admission_paise:50000,deposit_paise:50000,anchor_day:1,next_due_on:'2027-02-01',
    ...payment(475000,'2027-01-01','Arrival sample'),
  };
  await assert.rejects(invoke('admit',{...arrival,amount_paise:474999}),/full arrival balance/);
  assert.equal((await rows("select status from public.bookings where id=$1",[booking]))[0].status,'pending');
  const admitted = (await invoke('admit', arrival)).id;
  assert.equal((await ledger('advance_applied',booking)).length,1);
  assert.equal((await ledger('advance_applied',booking))[0].cash_paise,0);
  const january = await report(site,'2027-01-01');
  assert.equal(january.cash_in_paise,475000);
  assert.equal(january.deposits_held_paise,100000);
  assert.equal(january.other_income_paise,50000);
  assert.equal((await report(site,'2027-02-01')).earned_rent_paise,0);
  assert.equal((await report(site,'2026-12-01')).cash_in_paise,1125000);
  console.log('PASS booking conversion, arrival balance and deposit classification');

  const cancellable = (await invoke('reserve',{
    property_id:site,bed_id:beds[3],name:'Sample Cancellation',phone:'9000000003',join_on:'2027-01-08',
    rent_paise:750000,advance_paise:375000,...payment(375000,'2027-01-04','Cancel fixture'),
  })).id;
  await invoke('cancel_booking',{booking_id:cancellable,refund_paise:100000,refund_on:'2027-01-05',method:'upi',reference:'Refund test',reason:'Approved partial refund'});
  const rebooking = (await invoke('reserve',{property_id:site,bed_id:beds[3],name:'Sample Rebooking',
    phone:'9000000004',join_on:'2027-01-09',rent_paise:750000,advance_paise:0})).id;
  assert.notEqual(rebooking,cancellable);
  await invoke('cancel_booking',{booking_id:cancellable,retain_paise:275000,reason:'Approved decision'});
  assert.equal((await rows('select status from public.bookings where id=$1',[rebooking]))[0].status,'pending');
  assert.equal((await rows('select status from public.beds where id=$1',[beds[3]]))[0].status,'reserved');

  assert.equal(nextAnchor('2027-01-31',31),'2027-02-28');
  assert.equal(nextAnchor('2028-01-31',31),'2028-02-29');
  assert.equal(nextAnchor('2028-02-29',31),'2028-03-31');
  assert.equal(todayInIndia(new Date('2026-12-31T18:31:00Z')),'2027-01-01');
  assert.equal(paise('125.07'),12507);
  assert.equal((await rows("select manager_ops.anchor('2028-02-01',31)::text as day"))[0].day,'2028-02-29');
  console.log('PASS leap year, original anchor and IST midnight');

  await invoke('notice',{occupancy_id:admitted,given_on:'2027-01-05',planned_on:'2027-01-19',channel:'whatsapp'});
  await clock('2027-01-20');
  await invoke('generate_rent',{property_id:site,through:'2027-01-22'});
  assert.equal((await rows('select status from public.occupancies where id=$1',[admitted]))[0].status,'active');
  const exit = await invoke('depart',{occupancy_id:admitted,left_on:'2027-01-20'});
  assert.equal(exit.notice_eligible,true);
  assert.equal((await rows('select status from public.beds where id=$1',[beds[2]]))[0].status,'available');
  await invoke('depart',{occupancy_id:arrears,left_on:'2027-01-20'});
  assert.equal((await listBills()).find(row=>row.id===dec.id).stay_active,false);
  await invoke('collect_rent',{bill_id:dec.id,...payment(740000,'2027-01-20','Late receipt'),
    deduction_paise:10000,deduction_reason:'Approved food adjustment'});
  assert.equal((await listBills()).find(row=>row.id===dec.id).outstanding_paise,0);
  assert.equal((await ledger('rent_receipt',jan.id)).length,1);
  const reversed = await invoke('correct_rent',{bill_id:dec.id,corrected_on:'2027-01-20',reason:'Sample correction'});
  assert.equal(reversed.id,dec.id);
  assert.equal((await listBills()).find(row=>row.id===dec.id).outstanding_paise,750000);
  assert.equal((await ledger('correction',dec.id)).length,2);
  await invoke('collect_rent',{bill_id:dec.id,...payment(740000,'2027-01-20','Late receipt'),
    deduction_paise:10000,deduction_reason:'Approved food adjustment'});
  await clock('2027-02-02');
  await invoke('deposit_settlement',{occupancy_id:admitted,outcome:'return',amount_paise:50000,
    settled_on:'2027-02-02',reason:'Eligible notice verified',method:'upi',reference:'Deposit return sample'});
  assert.equal((await report(site,'2027-02-01')).cash_out_paise,50000);
  assert.equal((await report(site,'2027-02-01')).paid_operating_paise,0);
  assert.equal((await report(site,'2027-01-01')).deposits_held_paise,100000);
  console.log('PASS notice, confirmed departure, arrears after departure and later refund');

  const supplier = (await invoke('supplier_bill',{property_id:null,supplier:'Sample Kitchen',
    category:'food',bill_on:'2027-01-05',due_on:'2027-02-08',amount_paise:60000,reference:'invoice-1'})).id;
  const supplierSecond = (await invoke('supplier_bill',{property_id:null,supplier:'Sample Kitchen',
    category:'food',bill_on:'2027-01-07',due_on:'2027-02-08',amount_paise:60000,reference:'invoice-2'})).id;
  await invoke('link_statement',{bill_ids:[supplier,supplierSecond],statement_reference:'statement-1'});
  const settlement = {payable_id:supplier,statement:true,paid_on:'2027-02-02',method:'upi'};
  await assert.rejects(invoke('supplier_payment',{...settlement,amount_paise:120001,reference:'invalid settlement'}),/exceeds the statement balance/);
  assert.equal((await report(null,'2027-02-01')).cash_out_paise,50000);
  await invoke('supplier_payment',{...settlement,amount_paise:65000,reference:'settle-1'});
  const balances = (await rows('select public.manager_payable_list($1) as bills',[org]))[0].bills;
  assert.equal(balances.find(bill => bill.id === supplier).outstanding_paise,0);
  assert.equal(balances.find(bill => bill.id === supplierSecond).outstanding_paise,55000);
  await invoke('supplier_payment',{...settlement,amount_paise:55000,reference:'settle-2'});
  await invoke('transfer',{property_id:site,amount_paise:100000,paid_on:'2027-02-02',method:'upi',reference:'transfer-1',from_account:'Checking',to_account:'Reserve'});
  await invoke('owner_draw',{property_id:site,amount_paise:15000,paid_on:'2027-02-02',method:'upi',reference:'draw-1'});
  assert.equal((await report(null,'2027-01-01')).accrued_cost_paise,120000);
  assert.equal((await report(site,'2027-01-01')).accrued_cost_paise,0);
  assert.equal((await report(null,'2027-02-01')).accrued_cost_paise,0);
  assert.equal((await report(null,'2027-02-01')).cash_out_paise,185000);
  assert.equal((await report(null,'2027-02-01')).transfers_paise,100000);
  await invoke('recurring',{name:'Sample salary',category:'salary',due_day:10,amount_paise:200000,property_id:second});
  assert.equal((await invoke('generate_payables',{month:'2027-02-01'})).created,1);
  assert.equal((await invoke('generate_payables',{month:'2027-02-01'})).created,0);
  console.log('PASS shared bill, statement, separate settlement, transfers, draws and recurring obligations');

  await invoke('move_bed',{occupancy_id:bridgeStay,bed_id:beds[6],moved_on:'2027-02-01'});
  const moved = (await rows('select public.manager_snapshot($1,$2) as snapshot',[org,site]))[0].snapshot.stays.find(stay => stay.id === bridgeStay);
  assert.equal(moved.bed_moves[0].from_bed,'1');
  assert.equal(moved.bed_moves[0].to_bed,'7');
  assert.equal((await rows('select status from public.beds where id=$1',[beds[0]]))[0].status,'available');
  const arrivalBill = (await listBills()).find(bill => bill.occupancy_id === admitted);
  await invoke('rent_refund',{bill_id:arrivalBill.id,refund_on:'2027-02-02',amount_paise:10000,method:'upi',reference:'rent exception',reason:'Verified approved exception'});
  assert.equal((await report(site,'2027-02-01')).other_income_paise,-10000);
  assert.equal((await listBills()).find(bill => bill.id === arrivalBill.id).outstanding_paise,0);
  console.log('PASS bed move history and approved rent refund with previous bill preserved');

  const lead = (await invoke('lead',{name:'Sample Enquiry',phone:'9000000005',source:'maps',property_id:site,
    move_in_on:'2027-02-05',follow_up_on:'2027-02-02'})).id;
  await invoke('reserve',{property_id:site,bed_id:beds[4],lead_id:lead,join_on:'2027-02-05',rent_paise:750000,advance_paise:0});
  assert.equal((await rows('select status from public.manager_leads where id=$1',[lead]))[0].status,'booked');
  await assert.rejects(invoke('reserve',{property_id:site,bed_id:beds[5],lead_id:lead,join_on:'2027-02-05',rent_paise:750000,advance_paise:0}),/open enquiry/);

  await db.query("insert into storage.objects(bucket_id,name) values ('tenant-photos',$1),('tenant-photos',$2)",[`${org}/sample.jpg`,`${otherOrg}/sample.jpg`]);
  await db.exec('set role authenticated');
  assert.equal((await rows('select id from storage.objects')).length,1);
  await assert.rejects(db.query("update public.occupancies set status='ended' where id=$1",[bridgeStay]),/Use manager operations/);
  await assert.rejects(db.query("update public.beds set status='available' where id=$1",[beds[6]]),/Use manager operations/);
  await authAs(outsider);
  assert.equal((await rows('select id from public.manager_rent_bills')).length,0);
  await assert.rejects(invoke('collect_rent',receipt,randomUUID(),otherOrg),/Enable manager operations|outstanding bill/);
  await assert.rejects(rows('select public.manager_snapshot($1,$2)',[org,site]),/Manager access/);
  await authAs(staff);
  assert.equal((await rows('select enabled from public.manager_settings'))[0].enabled,true);
  await assert.rejects(invoke('depart',{occupancy_id:bridgeStay,left_on:'2027-02-02'}),/Manager access/);
  assert.equal((await rows('select id from storage.objects')).length,0);
  await db.exec('reset role');
  assert.equal((await rows("select public from storage.buckets where id='tenant-photos'"))[0].public,false);
  console.log('PASS enquiry conversion, org permissions, direct-write guard and private photo policy');

  await authAs(outsider);
  const sample = (await rows('select public.seed_sample_workspace() as id'))[0].id;
  assert.equal((await rows('select public.seed_sample_workspace() as id'))[0].id,sample);
  const demo = await rows('select name, phone from public.tenants where property_id=$1',[sample]);
  assert.equal(demo.length,12);
  assert.ok(demo.every(row => /^Sample resident \d+$/.test(row.name) && /^0[0-9]{9}$/.test(row.phone)));
  console.log('PASS synthetic sample workspace without contactable phone numbers');
} finally {
  await db.close();
}
