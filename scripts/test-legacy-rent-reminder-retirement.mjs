import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../supabase/functions/send-rent-reminders/index.ts',import.meta.url),'utf8');
let handler, sideEffects=0;
const forbid=()=>{sideEffects++;throw new Error('The retired sender attempted a side effect');};
vm.runInNewContext(source.replace(': Request',''), {
  Deno:{serve(fn){handler=fn;},env:{get:forbid}},
  Response,fetch:forbid,console:{log:forbid,warn:forbid,error:forbid},
});
assert.equal(typeof handler,'function');
for(const request of [
  {method:'GET'}, {method:'POST',body:JSON.stringify({phone:'private',amount:100})},
  {method:'OPTIONS'}, {method:'POST',headers:{authorization:'Bearer synthetic-invalid'}},
  {method:'POST',headers:{authorization:'Bearer synthetic-valid'}},
]){
  const result=await handler(request);
  assert.equal(result.status,410);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.deepEqual(await result.json(),{ok:false,code:'LEGACY_RENT_REMINDERS_DISABLED'});
}
assert.equal(sideEffects,0);
console.log('Retired rent sender: 5 no-send cases pass');
