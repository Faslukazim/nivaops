import assert from 'node:assert/strict';
import fs from 'node:fs';
import {projectExtension} from './projection.mjs';
const here=new URL('../../src/services/paymentService.js',import.meta.url);
const history=[{id:'a',occupancy_id:'stay-a',tenant_id:'t',month:'2026-12',amount:7500,status:'paid',occupancy:{status:'active'},tenant:{status:'active'}},{id:'b',occupancy_id:'stay-b',tenant_id:'t',month:'2026-12',amount:7500,status:'unpaid',occupancy:{status:'active'},tenant:{status:'active'}}];
let rpcResult, queryLog=[];
class Query {select(){return this} eq(k,v){queryLog.push(['eq',k,v]);return this} gte(){return this} lt(){return this} gt(k,v){queryLog.push(['gt',k,v]);return this} order(){return this} range(){return Promise.resolve({data:history,error:null})} then(resolve,reject){return Promise.resolve({data:history,error:null}).then(resolve,reject)}}
globalThis.testState={supabase:{from:()=>new Query(),rpc:async(name,args)=>{assert.equal(name,'stayb_extension_projection_snapshot');assert.deepEqual(args.bill_ids,['a','b']);return rpcResult}},allRows:async(q)=>(await q.range()).data};
let source=fs.readFileSync(here,'utf8').replace(/^import .*;$/gm,'');
source=`import {readProjectedRows,priorQueue} from '${new URL('../../src/utils/extensionProjection.mjs',import.meta.url)}'; const {supabase,allRows}=globalThis.testState; const hasSupabaseConfig=true;const dateInIndia=()=> '2027-01-01';\n`+source;
const service=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const p=projectExtension({billId:'a',stayId:'stay-a',orgId:'o',revision:'1',start:'2026-12-25',end:'2027-01-12',ordinaryGross:750000,extensionGross:450000,depositHeld:50000,approvedCredit:0,state:'extension',receipts:[]});
rpcResult={data:{verified_bill_ids:['a','b'],projections:[p]},error:null};
let rows=await service.fetchPaymentRecords('p','2026-12');assert.equal(rows[0].status,'paid');assert.equal(rows[0].extensionProjection.due,450000);assert.equal(rows[1].ordinaryActionAllowed,true);
rows=await service.fetchPriorRentBalances('p','2027-01');assert.equal(rows.length,2);assert(!queryLog.some(x=>x[1]==='status'||x[0]==='gt'));
rows=await service.fetchTenantPaymentHistory('t');assert.equal(rows[0].occupancy_id,'stay-a');assert.equal(rows[0].extensionProjection.due,450000);
rpcResult={data:{verified_bill_ids:['a'],projections:[p]},error:null};await assert.rejects(()=>service.fetchPaymentRecords('p','2026-12'),/Unverified/);
rpcResult={error:new Error('RPC unavailable')};await assert.rejects(()=>service.fetchTenantPaymentHistory('t'),/RPC unavailable/);
console.log('PASS: exact patched service reader, paid-original prior inclusion, raw receipt identity preserved, no fallback on partial/failed verification.');
