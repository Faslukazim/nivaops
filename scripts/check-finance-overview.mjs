import assert from 'node:assert/strict';
import {financeForecast} from '../src/utils/financeForecast.js';
import {earlierUnpaid,unpaidTotal,billsForMonth} from '../src/utils/upcomingBills.js';
const totals={profit:230190.5,expenses:[
  {category:'food',description:'Breakfast items',amount:6355},
  {category:'kitchen',description:'Gas',amount:8780},
  {category:'food',description:'Coconut',amount:3000},
  {category:'food',description:'Fish',amount:850},
  {category:'cleaning',amount:4500},
  {category:'cleaning',opening:'November',amount:100},
  {category:'food',scheduled:true,description:'Fish',amount:100},
  {category:'kitchen',description:'Viraku',amount:15000}
]};
const f=financeForecast(totals,'2026-12-17');
assert.equal(f.spent,23485);
assert.equal(f.extra,19340.59);
assert.equal(f.expected,210849.91);
assert.equal(financeForecast(totals,'2026-12-31').expected,totals.profit);
assert.equal(financeForecast(totals,'2028-02-28').left,1);
const bills=[{first_due:'2026-10-31',amount:100,monthly:true,label:'Rent',upcoming_bill_payments:[
  {due_on:'2026-10-31',amount:100},{due_on:'2026-11-30',amount:40},{due_on:'2026-12-31',amount:15}
]},{first_due:'2027-01-01',amount:500,label:'Later'}];
assert.equal(unpaidTotal([...earlierUnpaid(bills,'2026-12'),...billsForMonth(bills,'2026-12')]),145);


const emi={category:'loan_emi',amount:5117};
const forecast=(expenses,scheduled=[])=>financeForecast({...totals,expenses:[...totals.expenses,...expenses]},'2026-12-17',scheduled);
assert.equal(f.afterEmi,f.expected);
for(const projection of [forecast([emi]),forecast([],[emi]),
  forecast([{...emi,scheduled:true,amount:2000}],[emi]),forecast([{...emi,scheduled:true}],[emi])]){
  assert.equal(projection.expected,210849.91);
  assert.equal(projection.emi,5117);
  assert.equal(projection.afterEmi,205732.91);
}
assert.equal(forecast([emi],[{...emi,amount:100.25}]).afterEmi,205632.66);
