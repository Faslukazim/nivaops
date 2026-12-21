import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { randomUUID, createHash, createHmac } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
const settings=new Map([
  ["STAYB_DRIVE_SHORT_STAY_ENABLED","false"],["STAYB_DRIVE_HMAC_KEY","a".repeat(64)],
  ["STAYB_DRIVE_ENDPOINT","https://script.google.com/macros/s/SyntheticDeployment/exec"],
  ["SUPABASE_URL","https://synthetic.invalid"],["SUPABASE_SERVICE_ROLE_KEY","internal-service-fixture"],
  ["SUPABASE_ANON_KEY","anon-fixture"],
]);
let edge, simulateLostCommitResponse=false, calls=[];
const folder={mimeType:"application/vnd.google-apps.folder",capabilities:{canAddChildren:true},permissions:[{type:"user",role:"owner"}]};
let files=new Map();
const gasProperties=new Map([
  ["NIVAOPS_UPLOAD_KEY",settings.get("STAYB_DRIVE_HMAC_KEY")],
  ["NIVAOPS_GUEST_ID_FOLDER","test_folder_fixture"],
  ["NIVAOPS_ALLOW_GUEST_IDS","YES"],
]);
const driveScript=vm.createContext({
  ContentService:{MimeType:{JSON:"json"},createTextOutput:value=>({setMimeType:()=>value})},
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>gasProperties.get(key)})},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
  Utilities:{Charset:{UTF_8:"utf8"},DigestAlgorithm:{SHA_256:"sha256"},computeHmacSha256Signature:(s,k)=>Array.from(createHmac("sha256",k).update(s).digest()),
    computeDigest:(_,b)=>Array.from(createHash("sha256").update(Buffer.from(b)).digest()),
    base64Decode:s=>Array.from(Buffer.from(s,"base64")),base64Encode:b=>Buffer.from(b).toString("base64"),
    newBlob:(bytes,type)=>({bytes,type}),
  },
  Drive:{Files:{
    get(id){if(id==="test_folder_fixture")return folder; if(!files.has(id))throw Error("File missing");return files.get(id);},
    list({q}){return {files:[...files.values()].filter(f=>!f.trashed&&f.appProperties&&q.includes(f.appProperties.nivaopsUpload))}},
    create(row,blob){const file={...row,id:"fixture_"+randomUUID(),permissions:[{type:"user",role:"owner"}],bytes:blob.bytes,size:String(blob.bytes.length)};files.set(file.id,file);return file;},
    update(update,id){Object.assign(files.get(id),update);},
  }},
  ScriptApp:{getOAuthToken:()=>"fixture-only"},
  UrlFetchApp:{fetch:(address,opts)=>{
    const url=new URL(address),id=url.pathname.split("/").at(-1);
    assert.equal(url.origin,"https://www.googleapis.com");assert.equal(url.searchParams.get("alt"),"media");
    assert.equal(opts.followRedirects,false);assert.equal(opts.headers.Authorization,"Bearer fixture-only");
    return {getResponseCode:()=>200,getBlob:()=>({getBytes:()=>files.get(id).bytes})};
  }},
});
vm.runInContext(await readFile(new URL("./Bridge.gs",import.meta.url),"utf8"),driveScript);
const requests=new Map();
const fetchMock=async (url,init)=>{
  url=new URL(url);
  if(url.origin==="https://script.google.com"){
    assert.equal(url.href,settings.get("STAYB_DRIVE_ENDPOINT"));assert.equal(init.redirect,"manual");
    assert.equal(init.method,"POST");
    const body=JSON.parse(init.body);calls.push(body.op);
    const result=driveScript.doPost({postData:{contents:init.body}});
    const id=randomUUID();
    requests.set(id,result);
    return new Response(null,{status:302,headers:{Location:"https://script.googleusercontent.com/macros/echo?test="+id}});
  }
  assert.equal(url.origin,"https://script.googleusercontent.com");
  assert.equal(init.redirect,"error");
  assert.equal(init.body,undefined);
  const id=url.searchParams.get("test");
  const result=requests.get(id);
  requests.delete(id);
  return new Response(result,{headers:{"Content-Type":"application/json"}});
};
const names={
  stayb_drive_short_prepare:["p_id","p_kind","p_joining","p_resident","p_mobile","p_info","p_digest"],
  stayb_drive_short_finish:["p_id","p_file_id"],
  stayb_short_drive_ref:["p_request"],
  stayb_drive_short_mark_removed:["p_request","p_upload"],
};
function createClient(_url,key,opts){
  const auth=opts?.global?.headers?.Authorization||"";
  const service=key==="internal-service-fixture";
  return {
    auth:{getUser:async()=>({data:{user:["Bearer authorized-manager-fixture","Bearer ordinary-user-fixture"].includes(auth)?{id:"fixture"}:null}})},
    async rpc(name,args){
      const keys=names[name];assert.ok(keys);
      try{
        await db.exec(service?"set role service_role":"set role authenticated");
        await db.exec(auth==="Bearer authorized-manager-fixture"?"set test.manager='yes'":"set test.manager='no'");
        const {rows}=await db.query("select public."+name+"("+keys.map((_,i)=>"$"+(i+1)).join(",")+") v",
          keys.map(k=>k==="p_info"?JSON.stringify(args[k]):args[k]));
        if(name==="stayb_drive_short_finish"&&simulateLostCommitResponse){simulateLostCommitResponse=false;return {error:{code:"XX000"}};}
        return {data:rows[0].v};
      }catch(error){return {error:{code:error.code||"fixture-error"}};}
      finally{await db.exec("reset role");}
    },
  };
}
const context=vm.createContext({
  createClient, Deno:{env:{get:k=>settings.get(k)},serve:f=>edge=f},fetch:fetchMock,
  crypto:globalThis.crypto,TextEncoder,TextDecoder,URL,Headers,Response,AbortSignal,atob,
});
const source=await readFile(new URL("../../supabase/functions/stayb-drive-id/index.ts",import.meta.url),"utf8");
vm.runInContext(stripTypeScriptTypes(source.replace(/^import[^\n]*\n/m,""),{mode:"transform"}),context);
async function call(body,origin="https://book.staybhostels.in",token="",method="POST"){
  const r=await edge(new Request("https://synthetic.invalid/functions/v1/stayb-drive-id",{
    method,headers:{Origin:origin,"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
    ...(method==="POST"?{body:JSON.stringify(body)}:{}),
  }));
  assert.equal(r.headers.get("Cache-Control"),"no-store");
  return [r.status,r.status===204?null:await r.json()];
}
try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema stayb_admission_private;
    create table public.stayb_requests(id uuid default gen_random_uuid() primary key, phone text,
      arrival date, details jsonb, closed boolean default false, short_id_attached boolean default false,
      created_at timestamptz default now());
    create unique index on public.stayb_requests(phone,arrival) where not closed;
    create table stayb_admission_private.request_ids(uploaded_at timestamptz);
    create function stayb_admission_private.is_manager() returns boolean language sql
      as $$ select coalesce(current_setting('test.manager',true),'no')='yes' $$;
    create function public.stayb_request(kind text,joining date,resident text,mobile text,info jsonb) returns void
      language sql as $$ insert into public.stayb_requests(phone,arrival,details) values(mobile,joining,info) $$;
  `);
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221185000_stayb_short_drive_preview.sql",import.meta.url),"utf8"));
  const {rows:[date]}=await db.query(`select ((now() at time zone 'Asia/Kolkata')::date)::text as joining,
    ((now() at time zone 'Asia/Kolkata')::date+1)::text as checkout`);
  const pdf=Buffer.from("%PDF-1.4\n% Synthetic mock proof; no real guest data.");
  const body={op:"submit",id:randomUUID(),proof:pdf.toString("base64"),details:{
    kind:"standard",joining:date.joining,resident:"Synthetic guest",mobile:"6000000000",
    info:{room:"nonac",food:"with",flow:"short_stay_request_v5",accepted:true,arrivalTime:"03:00",checkout:date.checkout},
  }};
  assert.deepEqual(await call(body),[503,{code:"unavailable"}]);
  settings.set("STAYB_DRIVE_SHORT_STAY_ENABLED","true");
  assert.deepEqual(await call(body,"https://untrusted.invalid"),[403,{code:"forbidden"}]);
  assert.equal((await call({},"https://book.staybhostels.in","","OPTIONS"))[0],204);
  assert.deepEqual(await call({...body,proof:Buffer.from("A file of the wrong type").toString("base64")}),[400,{code:"invalid"}]);
  assert.equal(files.size,0);
  simulateLostCommitResponse=true;
  assert.deepEqual(await call(body),[503,{code:"unavailable"}]);
  assert.equal(files.size,1);
  assert.deepEqual(await call(body),[200,{ok:true}]);
  assert.equal(files.size,1);assert.deepEqual(calls,["upload"]);
  assert.deepEqual(await call({...body,id:randomUUID()}),[409,{code:"duplicate"}]);
  const {rows}=await db.query("select id,short_id_attached,details from public.stayb_requests");
  assert.equal(rows.length,1);assert.equal(rows[0].short_id_attached,true);assert.equal(rows[0].details.early,"03:00");
  assert.equal((await db.query("select count(*)::int v from stayb_admission_private.request_ids")).rows[0].v,0);
  const staffOrigin="https://nivaops.vercel.app";
  assert.deepEqual(await call({op:"read",id:rows[0].id},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"read",id:rows[0].id},staffOrigin,"authorized-manager-fixture"),
    [200,{type:"application/pdf",base64:pdf.toString("base64")}]);
  assert.deepEqual(await call({op:"remove",id:rows[0].id},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"remove",id:rows[0].id},staffOrigin,"authorized-manager-fixture"),[200,{removed:true}]);
  assert.equal([...files.values()][0].trashed,true);
  assert.deepEqual(await call({op:"read",id:rows[0].id},staffOrigin,"authorized-manager-fixture"),[404,{code:"missing"}]);
  assert.equal((await db.query("select short_id_attached from public.stayb_requests")).rows[0].short_id_attached,false);
  console.log("PASS: guest submit, metadata-only persistence, duplicate and uncertain-commit recovery, manager-only download/removal, and cleanup. Real migration and Edge/bridge source; simulated Google transport, Auth and base booking schema.");
} finally {await db.close();}
