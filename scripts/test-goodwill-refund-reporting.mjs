import test from 'node:test';
import assert from 'node:assert/strict';
import {periodTotals} from '../src/utils/periodTotals.js';
import {reconcileMonthlyAccounts,isBusinessExpense} from '../src/utils/financialEngine.js';
import {financeForecast} from '../src/utils/financeForecast.js';

const goodwill={id:'refund',propertyId:'elite',category:'goodwill_rent_refund',amount:1500,expenseDate:'2026-12-24'};
const deposit={id:'deposit',propertyId:'elite',category:'deposit_refund',amount:500,expenseDate:'2026-12-24'};
const food={id:'food',propertyId:'elite',category:'food',amount:1000,expenseDate:'2026-12-24'};
const report={properties:[{id:'elite',gross:7500,beds:11,meals:11},{id:'stayb',gross:9000,beds:11,meals:11}],
 cash:[{property_id:'elite',day:'2026-12-07',kind:'receipts',value:7500},{property_id:'stayb',day:'2026-12-07',kind:'receipts',value:9000}],
 expenses:[goodwill,deposit,food],accruals:[],movements:[]};
test('₹1,500 goodwill and ₹500 deposit refund are separate cash outflows; only rent goodwill reduces income',()=>{
 const t=periodTotals(report,['elite'],false);
 assert.equal(t.rentRefunds,1500);
 assert.equal(t.earned,6000);assert.equal(t.running,1000);assert.equal(t.profit,5000);
 assert.equal(t.inflow,7500);assert.equal(t.outflow,3000);assert.equal(t.net,4500);
 assert.equal(t.cost('deposit_refund'),500);assert.equal(t.cashCosts,1000);
 assert.ok(!t.operating.some(e=>e.id==='refund'||e.id==='deposit'));
 const other=periodTotals(report,['stayb'],false);
 assert.equal(other.rentRefunds,0);assert.equal(other.profit,9000);assert.equal(other.net,9000);
 const all=periodTotals(report,[],true);assert.equal(all.profit,t.profit+other.profit);assert.equal(all.net,t.net+other.net);
 assert.equal(financeForecast(t,'2026-12-24',[]).expected,t.profit);
});
test('direct cash reconciliation also subtracts goodwill exactly once and excludes it from operating costs',()=>{
 const t=reconcileMonthlyAccounts({paymentRecords:[{status:'paid',amount:7500,amountCollected:7500}],expenses:[goodwill,deposit,food],yearMonth:'2026-12'});
 assert.equal(isBusinessExpense(goodwill),false);assert.equal(t.outflow.goodwillRentRefunds,1500);assert.equal(t.outflow.depositRefunds,500);
 assert.equal(t.outflow.totalExpenses,3000);assert.equal(t.outflow.operationalExpenses,1000);assert.equal(t.netProfit,5000);assert.equal(t.netCashflow,4500);
});
test('a later-period goodwill refund reduces that period rent without rewriting earlier receipt',()=>{
 const after=periodTotals({properties:[{id:'elite',gross:0}],cash:[],expenses:[goodwill],accruals:[]},['elite'],false);
 assert.equal(after.earned,-1500);assert.equal(after.running,0);assert.equal(after.net,-1500);
 const earlier=periodTotals({...report,expenses:[]},['elite'],false);
 assert.equal(earlier.earned,7500);assert.equal(earlier.net,7500);
});
