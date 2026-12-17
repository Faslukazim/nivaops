import assert from 'node:assert/strict';
import {periodTotals} from '../src/utils/periodTotals.js';
const data={properties:[{id:'a',meals:2,beds:1,gross:90000},{id:'b',meals:1,beds:2}],cash:[],
  expenses:[{category:'food',propertyId:'a',amount:1000}]};
const before=periodTotals(data,[],true);
data.expenses.push({category:'opening_supplier',shared:true,amount:60000});
const after=periodTotals(data,[],true);
assert.equal(after.profit,before.profit);
assert.equal(after.running,1000);
assert.equal(after.net,before.net-60000);
assert.equal(after.cost('opening_supplier'),60000);
assert.equal(periodTotals(data,['a'],false).cost('opening_supplier'),40000);
assert.equal(periodTotals(data,['b'],false).cost('opening_supplier'),20000);
