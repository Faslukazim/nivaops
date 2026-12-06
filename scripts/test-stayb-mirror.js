import assert from 'node:assert/strict';
import { verifyReaders, sheetWrites, snapshot, sourceTabs } from '../server/staybMirror.js';
const tenantId = '00000000-0000-0000-0000-000000000002';
const service = 'mirror@fixture.test';
const people = ['owner@fixture.test','manager@fixture.test'];
const perms = [...people,service].map((emailAddress,i)=>({emailAddress,type:'user',role:i===0?'owner':'writer'}));
assert.equal(verifyReaders(perms,people,service),true);
assert.equal(verifyReaders([...perms,{type:'anyone',role:'reader'}],people,service),false);
assert.equal(verifyReaders([...perms.slice(0,2),{...perms[2],role:'reader'}],people,service),false);
assert.equal(verifyReaders(perms.slice(0,2),people,service),false);
const pages = snapshot({
  properties:[{id:'p1',name:'StayB'},{id:'p2',name:'Elite'}],
  occupancies:[{id:'o1',property_id:'p1',monthly_rent:7500,status:'active',deposit_amount:500,
    tenant:{id:tenantId,name:'=not a formula',phone:'+919876543210',id_photo_url:'private/file.png'}}],
  payments:[{id:'r1',property_id:'p1',month:'2026-11',amount:7500,amount_collected:7200,
    paid_at:'2026-11-30T19:00:00Z',status:'paid'}],
  income:[{id:'i1',property_id:'p2',date:'2026-12-01',type:'extra_charge',amount:'200.25'}],
  expenses:[{id:'e1',property_id:null,expense_date:'2026-12-01',category:'food',amount:'300.10'},
    {id:'e2',property_id:'p2',expense_date:'2026-12-01',category:'deposit_refund',amount:500}],
  now:'2026-12-06T04:00:00Z',
});
assert.equal(pages[0][1][12],'https://nivaops.vercel.app/?tenant-id='+tenantId);
assert.ok(!JSON.stringify(pages).includes('private/file.png'));
assert.deepEqual(pages[4][1],['2026-12',7200,200.25,300.1,7100.15]);
assert.equal(pages[5][2][1],'NivaOps Settings');
const meta = sourceTabs.map((title,sheetId)=>({title,sheetId,gridProperties:{rowCount:10,columnCount:26}}));
meta.push({title:'Add Tenants',sheetId:107});
const req = sheetWrites(meta,pages);
assert.equal(req.length,6);
assert.equal(req[0].updateCells.range.endRowIndex,10);
assert.deepEqual(req[0].updateCells.rows[1].values[3].userEnteredValue,{stringValue:'=not a formula'});
assert.deepEqual(req[0].updateCells.rows[1].values[4].userEnteredValue,{stringValue:'+919876543210'});
assert.ok(!req.some(r=>r.updateCells.range.sheetId===107));
assert.throws(()=>sheetWrites(meta.slice(1),pages),/Unexpected mirror layout/);
console.log('Manual mirror tests passed: sharing, ID links, raw cells, date and totals, scoped atomic write.');
