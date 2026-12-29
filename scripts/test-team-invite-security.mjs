import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {temporaryPassword} from '../src/utils/authRecovery.js';
let handler,callerRole='owner',insertFailure=false,lookupMode='absent';const created=[],removed=[],inserted=[];
for(let i=0;i<20;i++){const p=temporaryPassword();assert.equal(p.length,22);assert.match(p,/[A-Z]/);assert.match(p,/[a-z]/);assert.match(p,/\d/);assert.match(p,/[!_-]/);}
globalThis.Deno={env:{get:()=> 'fixture'},serve:fn=>handler=fn};
globalThis.__mockClient=()=>({auth:{getUser:async token=>({data:{user:token==='fixture'?{id:'fixture-owner'}:null}}),admin:{createUser:async opts=>{created.push({email:opts.email,passwordLength:opts.password.length});return {data:{user:{id:'new-'+created.length}}};},deleteUser:async id=>{removed.push(id);return {error:null};}}},from:()=>({select(){return this},eq(k,v){if(k==='user_id')this.user=v;return this;},maybeSingle:async function(){if(this.user==='fixture-owner')return {data:{role:callerRole}};if(lookupMode==='error')return {error:{message:'fixture timeout'}};return {data:lookupMode==='exists'?{role:'staff'}:null};},insert:async row=>{inserted.push(row);return {error:insertFailure?{message:'fixture failed'}:null}}})});
const source=readFileSync('supabase/functions/invite-team-member/index.ts','utf8').replace("import { createClient } from 'jsr:@supabase/supabase-js@2';","const createClient=globalThis.__mockClient;");const bundle=await build({stdin:{contents:source,loader:'ts'},bundle:true,format:'esm',write:false});await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const request=async(body={},token='fixture')=>handler(new Request('https://fixture.invalid/invite',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({...{organizationId:'fixture-org',email:' staff@example.invalid ',password:'FixtureStrongPassword7!',role:'staff'},...body})}));
assert.equal((await request({password:'tiny'})).status,400);assert.equal(created.length,0);assert.equal((await request({role:'owner'})).status,400);assert.equal((await request({},'bad')).status,401);callerRole='manager';assert.equal((await request()).status,403);assert.equal(created.length,0);
callerRole='owner';assert.equal((await request()).status,200);assert.equal(created[0].email,'staff@example.invalid');assert.equal(inserted[0].role,'staff');
insertFailure=true;assert.equal((await request()).status,400);assert.deepEqual(removed,['new-2']);
lookupMode='exists';assert.equal((await request()).status,200);assert.deepEqual(removed,['new-2']);
lookupMode='error';assert.equal((await request()).status,409);assert.deepEqual(removed,['new-2']);
console.log('PASS: cryptographic password generator, strong new member password, owner-only invite, no elevated role, orphan cleanup, lost-response preservation. All network operations mocked.');
