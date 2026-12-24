import test from 'node:test';
import assert from 'node:assert/strict';
import {rentCycleBridge,renewalOnOrAfter,currentCoverage,verifiedCycleBill} from '../src/utils/rentCycleReview.js';
test('bridge starts on old renewal and ends before next new renewal',()=>{
 assert.deepEqual(rentCycleBridge({start:'2026-12-24',oldDay:24,newDay:1,rent:7500}),{start:'2026-12-24',end:'2027-01-01',nights:8,amount:2000,sameMonth:false});
 assert.deepEqual(rentCycleBridge({start:'2026-12-05',oldDay:5,newDay:20,rent:7500}),{start:'2026-12-05',end:'2026-12-20',nights:15,amount:3750,sameMonth:true});
 assert.equal(rentCycleBridge({start:'2028-02-24',oldDay:24,newDay:1,rent:7500}).nights,6);
 assert.equal(rentCycleBridge({start:'2027-02-24',oldDay:24,newDay:1,rent:7500}).nights,5);
 assert.equal(renewalOnOrAfter('2026-12-24',24),'2026-12-24');
 assert.equal(renewalOnOrAfter('2026-12-25',24),'2027-01-24');
});
test('invalid day, dates and amounts cannot quote',()=>{
 for(const patch of [{newDay:31},{newDay:24},{rent:0},{rent:Infinity},{start:'2026-02-30'},{start:'2026-12-23'}])assert.equal(rentCycleBridge({start:'2026-12-24',oldDay:24,newDay:1,rent:7500,...patch}),null);
});
test('exact current coverage and existing collected rent only',()=>{
 assert.deepEqual(currentCoverage('2026-12-24',1),{start:'2026-12-01',end:'2027-01-01'});
 assert.equal(currentCoverage('2026-12-24',25),null);
 const b={id:'bill',occupancy_id:'stay',month:'2026-12',status:'paid',paid_at:'2026-12-01',amount_collected:7500,receipt_method:'UPI'};
 const find=rows=>verifiedCycleBill(rows,'stay','2026-12-24',7500);
 assert.equal(find([b]),b);
 for(const patch of [{status:'unpaid'},{amount_collected:null},{amount_collected:7000},{receipt_method:null},{occupancy_id:'past'},{month:'2026-11'}])assert.equal(find([{...b,...patch}]),null);
 assert.equal(find([b,{...b,month:'2027-01'}]),null);assert.equal(find([b,{...b,id:'duplicate'}]),null);
 assert.equal(find(null),null);
});
