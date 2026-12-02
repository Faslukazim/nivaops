import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

process.env.VITE_SUPABASE_URL = 'http://127.0.0.1:41734';
process.env.VITE_SUPABASE_ANON_KEY = 'synthetic-key';
const server = await createServer({ logLevel:'error', server:{ host:'127.0.0.1', port:0 } });
let browser;
try {
  await server.listen();
  const app = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({
    executablePath:process.env.BROWSER_PATH || '/usr/bin/chromium',
    args:['--no-sandbox'],
  });

  for (const width of [320,390,1024]) {
    await exerciseManager(app,width);
    console.log(`PASS manager navigation and transactions at ${width}px`);
  }
} finally {
  await browser?.close();
  await server.close();
}

async function exerciseManager(app,width) {
  const context = await browser.newContext({
    viewport:{ width,height:800 }, isMobile:width < 640, hasTouch:width < 640,
    timezoneId:'Asia/Kolkata', serviceWorkers:'block',
  });
  const today = '2027-01-01';
  const person = { id:'owner',email:'owner@example.invalid',aud:'authenticated',app_metadata:{},user_metadata:{} };
  const token = [{alg:'HS256',typ:'JWT'},{exp:2147483640,sub:person.id,role:'authenticated'}]
    .map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.') + '.synthetic';
  const settings = {
    organization_id:'org',enabled:true,admission_paise:50000,deposit_paise:50000,advance_percent:50,
    notice_days:14,rent_defaults:{ '4-sharing':750000 },
  };
  const properties = [
    { id:'north',name:'Sample North',organization_id:'org',status:'active',upi_id:'sample@upi',total_beds:2 },
    { id:'south',name:'Sample South',organization_id:'org',status:'active',total_beds:1 },
  ];
  const room = { id:'room-1',room_number:'A1',beds:[
    { id:'bed-1',bed_number:'1',status:'occupied' }, { id:'bed-2',bed_number:'2',status:'available' },
  ] };
  const resident = {
    id:'stay-1',name:'Sample Resident',phone:'0000000000',bed_id:'bed-1',bed_number:'1',room_number:'A1',
    joined_on:'2026-12-01',status:'active',rent_paise:750000,deposit_paise:50000,
    billing:{ anchor_day:1,next_start:'2027-02-01' },
  };
  const bills = [{ ...resident,id:'bill-jan',occupancy_id:'stay-1',due_on:today,charge_paise:750000,
    outstanding_paise:750000,kind:'regular',history:[] }];
  const bookings = [];
  const leads = [];
  const postings = [];
  const payables = [{ id:'supplier-1',supplier:'Sample Supplier',property_id:null,category:'food',
    amount_paise:12507,outstanding_paise:12507,reference:'sample-invoice',due_on:'2027-01-02' }];
  const report = {
    earned_rent_paise:750000,other_income_paise:50000,accrued_cost_paise:12507,paid_operating_paise:18007,
    cash_in_paise:750000,cash_out_paise:18007,transfers_paise:0,financing_cost_paise:0,
    deposits_held_paise:50000,advances_held_paise:0,suppliers_owed_paise:12507,
  };
  const schedules = [{ id:'schedule',label:'Sample salary',amount_paise:200000,due_day:10,active:true,category:'salary',property_id:'north' }];
  const commands = [];
  let rejectRent = true;

  try {
    await context.addInitScript(session => {
      localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
      localStorage.setItem('stayops_property','north');
      localStorage.setItem('stayops_page','dashboard');
    }, { access_token:token,refresh_token:'synthetic',expires_at:2147483640,token_type:'bearer',user:person });

    const headers = {
      'access-control-allow-origin':'*','access-control-allow-methods':'*',
      'access-control-allow-headers':'*','content-type':'application/json',
    };
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === app) return route.continue();
      if (url.origin !== process.env.VITE_SUPABASE_URL) return route.abort();
      if (request.method() === 'OPTIONS') return route.fulfill({ status:204,headers });
      const respond = (json,status = 200) => route.fulfill({ status,headers,json });
      const resource = url.pathname.split('/').at(-1);
      if (url.pathname.startsWith('/auth/')) return respond(person);
      if (resource === 'memberships') return respond([{ organization_id:'org',role:'owner',organization:{ name:'Sample Org',approved:true,plan:'pro' } }]);
      if (resource === 'manager_settings') return respond([settings]);
      if (resource === 'properties') return respond(properties);
      if (resource === 'manager_snapshot') {
        if (!settings.enabled) return respond([]);
        return respond(request.postDataJSON().p_property === 'north'
          ? { today,rooms:[room],stays:[resident],bookings }
          : { today,rooms:[],stays:[],bookings:[] });
      }
      if (resource === 'manager_bills') return respond(bills);
      if (resource === 'manager_payable_list') return respond(payables);
      if (resource === 'manager_leads') return respond(leads);
      if (resource === 'manager_report') return respond(report);
      if (resource === 'manager_recurring') return respond(schedules);
      if (resource === 'manager_postings') return respond(postings);
      if (resource !== 'manager_command') return respond([]);
      const command = request.postDataJSON();
      const { p_action:action,p_data:data } = command;
      commands.push(command);
      if (action === 'collect_rent') {
        if (rejectRent) {
          rejectRent = false;
          return respond({ message:'Synthetic receipt failure' },503);
        }
        bills[0].outstanding_paise = 0;
        bills[0].correctable = true;
        bills[0].history.push({ id:'history-1',date:data.received_on,kind:'rent_receipt',
          cash_paise:data.amount_paise,applied_paise:data.amount_paise,reference:data.reference,method:data.method });
      }
      if (action === 'paid_expense') postings.push({ id:'expense-1',kind:action,cash_paise:-data.amount_paise,
        occurred_on:data.paid_on,category:data.category,property_id:data.property_id || null });
      if (action === 'reserve') {
        room.beds[1].status = 'reserved';
        bookings.push({ id:'booking-1',bed_id:'bed-2',name:data.name,expected_join_date:data.join_on,phone:data.phone,
          status:'pending',held_paise:data.advance_paise,agreed_rent_paise:data.rent_paise });
      }
      if (action === 'admit') {
        bookings.length = 0;
        room.beds[1].status = 'occupied';
      }
      if (action === 'notice') resident.planned_departure = data.planned_on;
      if (action === 'depart') {
        resident.status = 'ended';
        resident.left_on = data.left_on;
        room.beds[0].status = 'available';
      }
      if (action === 'deposit_settlement') resident.deposit_paise = 0;
      if (action === 'lead') leads.push({ ...data,id:'lead-1',status:'new' });
      if (action === 'supplier_payment') payables[0].outstanding_paise -= data.amount_paise;
      return respond({ id:'saved',notice_eligible:false });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date('2026-12-31T19:00:00Z'));
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    await page.goto(app);
    const main = page.getByRole('main');
    const sheet = page.getByRole('dialog');
    const button = (name,scope = main) => scope.getByRole('button',{ name,exact:true });
    const select = name => main.getByRole('combobox',{ name,exact:true });
    const field = name => sheet.getByLabel(name,{ exact:true });
    const nav = width < 640 ? page.getByRole('navigation',{ name:'Main navigation',exact:true }) : page;
    const navigation = title => nav.getByRole('button',{ name:title,exact:true }).filter({ visible:true });
    const command = action => commands.findLast(item => item.p_action === action).p_data;
    const assertFit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await main.getByRole('heading',{ name:'Today',exact:true }).waitFor();
    await assertFit();
    await button('Check rent').click();
    const href = await main.getByRole('link',{ name:'WhatsApp',exact:true }).getAttribute('href');
    assert.match(decodeURIComponent(href),/1 Jan.*sample@upi/);
    await button('Record payment').click();
    await field('Date verified').fill('2026-12-30');
    await field('Bank or cash reference').fill('sample-rent');
    await button('Confirm payment',sheet).click();
    await sheet.getByRole('alert').getByText('Synthetic receipt failure').waitFor();
    await button('Confirm payment',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    const rentRequests = commands.filter(item => item.p_action === 'collect_rent');
    assert.equal(rentRequests[0].p_key,rentRequests[1].p_key);
    assert.equal(command('collect_rent').bill_id,'bill-jan');
    assert.equal(command('collect_rent').received_on,'2026-12-30');
    await button('Paid').click();
    await button('Bill history').click();
    await sheet.getByText(/sample-rent/).waitFor();
    await button('Close',sheet).click();
    await assertFit();

    await navigation('Home').click();
    await button('Add expense').click();
    await field('Property or shared cost').selectOption('');
    await field('Amount (₹)').fill('180.07');
    await field('Bank or cash reference').fill('sample-expense');
    await button('Save',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    assert.equal(command('paid_expense').amount_paise,18007);
    assert.equal(command('paid_expense').property_id,'');

    await navigation('Rooms').click();
    await main.getByRole('button',{ name:/Room A1/ }).click();
    await main.getByRole('button',{ name:/Bed 2.*Available/ }).click();
    await button('Reserve bed',sheet).click();
    await field('Resident name').fill('Sample Booking');
    await field('Mobile number').fill('0000000000');
    await field('Room rate default').selectOption('750000');
    assert.equal(await field('Advance received (₹)').inputValue(),'3750');
    await field('Bank or cash reference').fill('sample-advance');
    await button('Save reservation',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    await main.getByRole('button',{ name:/Bed 2.*Sample Booking.*Reserved/ }).click();
    await button('View reservation',sheet).click();
    await button('Check in',sheet).click();
    assert.equal(await field('Verified amount received (₹)').inputValue(),'4750');
    await field('Bank or cash reference').fill('sample-arrival');
    await button('Confirm check-in',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    assert.equal(command('admit').booking_id,'booking-1');

    await navigation('Tenants').click();
    await main.getByRole('button',{ name:/Sample Resident/ }).click();
    await button('Record notice',sheet).click();
    await field('Planned move-out').fill('2027-01-15');
    await button('Save',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    assert.equal(command('notice').planned_on,'2027-01-15');
    await main.getByRole('button',{ name:/Sample Resident/ }).click();
    await button('Confirm move-out',sheet).click();
    await button('Confirm move-out',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    await button('Past').click();
    await main.getByRole('button',{ name:/Sample Resident/ }).click();
    await button('Settle deposit',sheet).click();
    await field('Reason or approved exception').fill('sample agreement');
    await field('Refund reference').fill('sample-return');
    await button('Save',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    assert.equal(command('deposit_settlement').amount_paise,50000);

    await navigation('Home').click();
    await main.getByRole('button',{ name:/Supplier bills/ }).click();
    await main.getByRole('button',{ name:/Sample Supplier/ }).click();
    await field('Bank or cash reference').fill('sample-settlement');
    await button('Save',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    await main.getByLabel('Include settled bills').check();
    await main.getByText('Paid',{ exact:true }).waitFor();
    await select('More finance options').selectOption('report');
    await main.getByText('Deposits held',{ exact:true }).waitFor();
    await select('More finance options').selectOption('recurring');
    await main.getByRole('button',{ name:/Sample salary/ }).waitFor();
    await select('More finance options').selectOption('settings');
    await main.getByRole('heading',{ name:'Manager setup',exact:true }).waitFor();
    await main.getByRole('button',{ name:'CSV template' }).waitFor();
    await assertFit();

    await navigation('Home').click();
    await button('Enquiries').click();
    await button('Add enquiry').click();
    await field('Name').fill('Sample Enquiry');
    await field('Mobile number').fill('0000000000');
    await button('Save',sheet).click();
    await sheet.waitFor({ state:'hidden' });
    await main.getByRole('button',{ name:/Sample Enquiry/ }).click();
    await button('Reserve a bed',sheet).click();
    assert.equal(await field('Resident name').inputValue(),'Sample Enquiry');
    await button('Close',sheet).click();
    await page.getByRole('combobox',{ name:'Property',exact:true }).selectOption('south');
    await main.getByRole('heading',{ name:'Today',exact:true }).waitFor();

    if (width === 390) {
      settings.enabled = false;
      await page.reload();
      await button('Check rent').click();
      await main.getByRole('navigation',{ name:'Finance',exact:true }).waitFor();
      await main.locator('summary').getByText('Settings',{ exact:true }).click();
      await main.getByText('Manager setup and opening balances',{ exact:true }).click();
      await main.getByRole('alert').getByText('Inventory is unavailable. Check the workspace migration before importing.').waitFor();
      await main.getByRole('navigation',{ name:'Finance',exact:true }).waitFor();
    }
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
