import {route} from './route.mjs';
import assert from 'node:assert/strict';
const msg={id:'1',type:'image',from:'919999999999',timestamp:100000};
const value={metadata:{phone_number_id:'1539168735945069'},messages:[msg,msg]};
const other={id:'353724397834113',changes:[{field:'messages',value}]};
const run=v=>route({object:'whatsapp_business_account',entry:[other,{id:'2138978976760031',changes:[{field:'messages',value:v}]}]},100001);
assert.deepEqual(run(value).others,[other]);
assert.deepEqual([...run(value).senders],[msg.from]);
for (const v of [{...value,metadata:{}},{...value,messages:[],statuses:[]},...[
  {timestamp:1},{type:'reaction'},{type:'system'},{from:'918137010627'}
].map(change=>({...value,messages:[{...msg,...change}]}))]) assert.equal(run(v).senders.size,0);
const owner={...msg,type:'text',from:'919633310117',text:{body:'Hi'}};
const tenant={...owner,from:'919999999999'};
const press={...owner,id:'2',type:'interactive',interactive:{button_reply:{id:'dues'}}};
const batch=run({...value,messages:[tenant,owner,owner,press]});
assert.deepEqual([...batch.senders],[tenant.from]);
assert.deepEqual(batch.commands.map(m=>m.command),['Hi','dues']);
assert.equal(run({...value,messages:[tenant]}).commands.length,0);
assert.equal(run({...value,messages:[{...owner,timestamp:97000}]}).commands.length,0);
assert.equal(run({...value,metadata:{},messages:[owner]}).commands.length,0);
