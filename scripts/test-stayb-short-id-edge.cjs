
const assert = require("node:assert/strict");
const vm=require("node:vm");
const {stripTypeScriptTypes}=require("node:module");
const {webcrypto}=require("node:crypto");
// Current code plus the exact pre-change cached client/edge source. Node 24+.
const fs=require("node:fs"), path=require("node:path"), {execFileSync}=require("node:child_process");
const root=path.resolve(__dirname,"..");
const base="c0b8dc543894090296d02f31ef7591a3078fd1ec";
const old=(p)=>execFileSync("git",["show",base+":"+p],{cwd:root,encoding:"utf8"});
const current=(p)=>fs.readFileSync(path.join(root,p),"utf8");
const oldEdge=old("supabase/functions/stayb-drive-id/index.ts"),newEdge=current("supabase/functions/stayb-drive-id/index.ts"),oldClient=old("src/lib/staybDriveId.js"),newClient=current("src/lib/staybDriveId.js");
const guestOrigin="https://book.staybhostels.in",proof=Buffer.from("%PDF-1.4\n% synthetic ID bytes, not a real ID").toString("base64"),bytes=Buffer.from(proof,"base64").length;
async function runEdge(source,prepareResult,finishResult){
 let handler, driveCalls=0, rpcCalls=[];
 const settings=new Map([["STAYB_DRIVE_SHORT_STAY_ENABLED","true"],["STAYB_DRIVE_HMAC_KEY","a".repeat(64)],["STAYB_DRIVE_ENDPOINT","https://script.google.com/macros/s/Synthetic/exec"],["SUPABASE_URL","https://synthetic.invalid"],["SUPABASE_SERVICE_ROLE_KEY","fixture-only"]]);
 const ctx=vm.createContext({createClient:()=>({rpc:async(name,args)=>{rpcCalls.push(name);if(name==="stayb_drive_short_prepare")return prepareResult;if(name==="stayb_drive_short_finish")return finishResult;throw Error("unexpected RPC "+name);}}),
 Deno:{env:{get:k=>settings.get(k)},serve:f=>handler=f},crypto:webcrypto,TextEncoder,TextDecoder,URL,Headers,Response,AbortSignal,atob,
 fetch:async (url,init)=>{assert.equal(url.origin,"https://script.google.com");assert.equal(init.method,"POST");let body=JSON.parse(init.body);assert.equal(body.op,"upload");assert.equal(body.data,proof);driveCalls++;return new Response(JSON.stringify({ok:true,fileId:"synthetic_file_reference",byteSize:bytes}),{headers:{"Content-Type":"application/json"}});}});
 vm.runInContext(stripTypeScriptTypes(source.replace(/^import[^\n]*\n/m,""),{mode:"transform"}),ctx);
 let res=await handler(new Request("https://synthetic.invalid/functions/v1/stayb-drive-id",{method:"POST",headers:{Origin:guestOrigin,"Content-Type":"application/json"},body:JSON.stringify({op:"submit",id:"f9200000-0000-4000-8000-000000000099",proof,details:{kind:"standard",joining:"2026-12-23",resident:"Synthetic guest",mobile:"9876543114",info:{flow:"short_stay_request_v7",room:"nonac",food:"without",accepted:true,arrivalTime:"10:00",checkout:"2026-12-24"}}})}));
 return {status:res.status,body:await res.json(),driveCalls,rpcCalls};
}
async function runClient(source,code){
 const stub={functions:{invoke:async()=>({error:{context:{json:async()=>({code})}}})}};
 const codeBody=source.replace(/^import[^\n]*\n/m,"").replace(/import\.meta\.env\.VITE_STAYB_SHORT_DRIVE_PREVIEW/g,"'true'").replaceAll("export ","")+"; return callStaybDriveId;";
 const call=Function("supabase",codeBody)(stub);
 try{await call("submit","synthetic");return {success:true};}catch(e){return {success:false,code:e.code??null};}
}
(async()=>{
 const conflict=await runEdge(newEdge,{error:{code:"PST01"}});
 assert.deepEqual(conflict,{status:409,body:{code:"existing_booking"},driveCalls:0,rpcCalls:["stayb_drive_short_prepare"]});
 const dup=await runEdge(newEdge,{error:{code:"23505"}});assert.equal(dup.status,409);assert.equal(dup.body.code,"duplicate");assert.equal(dup.driveCalls,0);
 const lateConflict=await runEdge(newEdge,{data:"ready"},{error:{code:"PST01"}});assert.equal(lateConflict.status,409);assert.equal(lateConflict.body.code,"existing_booking");assert.equal(lateConflict.driveCalls,1);
 const lateDup=await runEdge(newEdge,{data:"ready"},{error:{code:"23505"}});assert.equal(lateDup.status,409);assert.equal(lateDup.body.code,"duplicate");assert.equal(lateDup.driveCalls,1);
 const success=await runEdge(newEdge,{data:"ready"},{data:"saved"});assert.equal(success.status,200);assert.deepEqual(success.body,{ok:true});assert.equal(success.driveCalls,1);
 const retry=await runEdge(newEdge,{data:"saved"});assert.equal(retry.status,200);assert.equal(retry.driveCalls,0);assert.deepEqual(retry.rpcCalls,["stayb_drive_short_prepare"]);
 const unknown=await runEdge(newEdge,{data:"ready"},{error:{code:"XX000"}});assert.equal(unknown.status,503);assert.equal(unknown.driveCalls,1);assert.deepEqual(unknown.rpcCalls,["stayb_drive_short_prepare","stayb_drive_short_finish"]);
 const cached=await runEdge(oldEdge,{error:{code:"PST01"}});assert.equal(cached.status,503);assert.notEqual(cached.body.code,"duplicate");assert.equal(cached.driveCalls,0);
 const cachedValid=await runEdge(oldEdge,{data:"ready"},{data:"saved"});assert.equal(cachedValid.status,200);assert.deepEqual(cachedValid.body,{ok:true});
 assert.deepEqual(await runClient(newClient,"existing_booking"),{success:false,code:"PST01"});
 assert.deepEqual(await runClient(newClient,"duplicate"),{success:false,code:"23505"});
 assert.deepEqual(await runClient(newClient,"invalid"),{success:false,code:"22023"});
 assert.deepEqual(await runClient(oldClient,"existing_booking"),{success:false,code:null});
 console.log("13 edge/client compatibility scenarios passed (no network or Drive writes)");
})().catch(e=>{console.error(e);process.exitCode=1});
