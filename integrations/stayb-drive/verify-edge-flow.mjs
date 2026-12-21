import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { randomUUID, createHash, createHmac } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";

const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
const db = new PGlite();
const org="d58a3cb8-9b68-4947-b743-0da9f0e27a41";
const manager=randomUUID(),ordinary=randomUUID(),property=randomUUID(),tenant=randomUUID(),foreignTenant=randomUUID();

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
  stayb_monthly_full_prepare:["p_id","p_name","p_phone","p_emergency_name","p_emergency_phone","p_rules","p_digest","p_photo_digest","p_intake"],
  stayb_monthly_stage_id:["p_id","p_file"],
  stayb_monthly_photo_prepare:["p_id","p_digest"],
  stayb_monthly_photo_finish:["p_id","p_upload","p_file"],
  stayb_monthly_photo_ref:["p_id"],
  stayb_monthly_prepare:["p_id","p_name","p_phone","p_emergency_name","p_emergency_phone","p_rules","p_digest"],
  stayb_monthly_finish:["p_id","p_file"],
  stayb_monthly_drive_ref:["p_id"],
  stayb_drive_recovery:["p_ack"],
  stayb_drive_short_prepare:["p_id","p_kind","p_joining","p_resident","p_mobile","p_info","p_digest"],
  stayb_drive_short_finish:["p_id","p_file_id"],
  stayb_drive_invite_prepare:["p_invite","p_name","p_phone","p_rules","p_digest"],
  stayb_drive_invite_finish:["p_invite","p_upload","p_file"],
  stayb_drive_invite_ref:["p_invite"],
  stayb_drive_staff_prepare:["p_id","p_actor","p_kind","p_target","p_digest","p_payload"],
  stayb_drive_staff_finish:["p_id","p_actor","p_file"],
  stayb_drive_staff_ref:["p_upload"],
  stayb_short_drive_ref:["p_request"],
  stayb_drive_short_mark_removed:["p_request","p_upload"],
};
function createClient(_url,key,opts){
  const auth=opts?.global?.headers?.Authorization||"";
  const service=key==="internal-service-fixture";
  return {
    auth:{getUser:async()=>({data:{user:["Bearer authorized-manager-fixture","Bearer ordinary-user-fixture"].includes(auth)?{id:auth.includes("authorized-manager")?manager:ordinary}:null}})},
    async rpc(name,args){
      const keys=names[name];assert.ok(keys);
      try{
        await db.exec(service?"set role service_role":"set role authenticated");
        await db.exec(auth==="Bearer authorized-manager-fixture"?"set test.manager='yes'":"set test.manager='no'");
        await db.exec("set test.uid='"+(auth.includes("authorized-manager")?manager:ordinary)+"'");
        const {rows}=await db.query("select public."+name+"("+keys.map((_,i)=>"$"+(i+1)).join(",")+") v",
          keys.map(k=>["p_info","p_payload","p_intake"].includes(k)?JSON.stringify(args[k]):args[k]));
        if(["stayb_drive_short_finish","stayb_drive_invite_finish","stayb_drive_staff_finish","stayb_monthly_finish","stayb_monthly_photo_finish"].includes(name)&&simulateLostCommitResponse){simulateLostCommitResponse=false;return {error:{code:"XX000"}};}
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
    create schema auth;
    create schema storage;
    create table storage.objects(bucket_id text,name text);
    alter table storage.objects enable row level security;
    create policy allowed_fixture on storage.objects using (true) with check (true);
    grant usage on schema storage to anon,authenticated;
    grant select,insert,update on storage.objects to anon,authenticated;
    create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid',true)::uuid $$;
    create table public.organizations(id uuid primary key,approved boolean);
    create table public.memberships(user_id uuid,organization_id uuid,role text);
    create table public.properties(id uuid primary key,organization_id uuid);
    create table public.tenants(id uuid primary key,organization_id uuid,id_photo_url text);
    create table public.income_records(id uuid primary key,property_id uuid,organization_id uuid,
      type text,amount numeric,daily_rate numeric,days int,date date,name text,phone text,note text,id_photo_url text);
    create table public.stayb_short_admissions(id uuid primary key, expires_at timestamptz,
      submitted_at timestamptz, full_name text, phone text);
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
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221185100_stayb_drive_invite_intake.sql",import.meta.url),"utf8"));
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221185200_stayb_drive_staff_intake.sql",import.meta.url),"utf8"));
  await db.query("insert into public.organizations values($1,true)",[org]);
  await db.query("insert into public.memberships values($1,$2,'manager'),($3,$2,'staff')",[manager,org,ordinary]);
  await db.query("insert into public.properties values($1,$2)",[property,org]);
  await db.query("insert into public.tenants values($1,$2,'old/test.jpg'),($3,$4,null)",[tenant,org,foreignTenant,randomUUID()]);
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221185300_stayb_drive_cutover_fence.sql",import.meta.url),"utf8"));
  await db.exec("begin");
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221220000_stayb_drive_recovery.sql",import.meta.url),"utf8"));
  await db.exec("commit");
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221220100_stayb_monthly_admission.sql",import.meta.url),"utf8"));
  await db.exec(await readFile(new URL("../../supabase/migrations/20261221220200_stayb_monthly_full_admission.sql",import.meta.url),"utf8"));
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
  const invite=randomUUID(),expired=randomUUID();
  await db.query("insert into public.stayb_short_admissions(id,expires_at) values($1,now()+interval '1 day'),($2,now()-interval '1 day')",[invite,expired]);
  const inviteBody={op:"invite-submit",id:invite,proof:pdf.toString("base64"),
    details:{name:"Synthetic invite",phone:"6000000001",rules:true}};
  assert.deepEqual(await call({...inviteBody,id:expired}),[400,{code:"invalid"}]);
  assert.equal(files.size,1);
  simulateLostCommitResponse=true;
  assert.deepEqual(await call(inviteBody),[503,{code:"unavailable"}]);
  assert.deepEqual(await call(inviteBody),[200,{ok:true}]);
  assert.deepEqual(await call({...inviteBody,details:{...inviteBody.details,name:"Different"}}),[409,{code:"duplicate"}]);
  assert.equal(files.size,2);
  const checkInvite=(await db.query("select submitted_at,full_name from public.stayb_short_admissions where id=$1",[invite])).rows[0];
  assert.ok(checkInvite.submitted_at); assert.equal(checkInvite.full_name,"Synthetic invite");
  assert.deepEqual(await call({op:"invite-read",id:invite},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"invite-read",id:invite},staffOrigin,"authorized-manager-fixture"),
    [200,{type:"application/pdf",base64:pdf.toString("base64")}]);
  assert.deepEqual(await call({op:"invite-read",id:expired},staffOrigin,"authorized-manager-fixture"),[404,{code:"missing"}]);
  assert.ok(!(await db.query("select exists(select 1 from information_schema.columns where table_name='drive_invite_uploads' and data_type='bytea') v")).rows[0].v);
  const staffBody={op:"staff-submit",id:randomUUID(),proof:pdf.toString("base64"),kind:"tenant",target:tenant,details:{}};
  assert.deepEqual(await call(staffBody,staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({...staffBody,target:foreignTenant},staffOrigin,"authorized-manager-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call(staffBody),[403,{code:"forbidden"}]);
  assert.equal(files.size,2);
  const [tenantStatus,tenantResult]=await call(staffBody,staffOrigin,"authorized-manager-fixture");
  assert.equal(tenantStatus,200);assert.equal(tenantResult.path,org+"/drive-id/"+staffBody.id);
  assert.deepEqual(await call({op:"staff-read",id:staffBody.id},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"staff-read",id:staffBody.id},staffOrigin,"authorized-manager-fixture"),
    [200,{type:"application/pdf",base64:pdf.toString("base64")}]);
  assert.equal((await db.query("select previous_ref from stayb_admission_private.drive_staff_uploads where id=$1",[staffBody.id])).rows[0].previous_ref,"old/test.jpg");
  const guestBody={...staffBody,id:randomUUID(),kind:"day_guest",target:property,
    details:{date:date.joining,name:"Synthetic Day Guest",days:3,daily_rate:450,note:"test"}};
  simulateLostCommitResponse=true;
  assert.deepEqual(await call(guestBody,staffOrigin,"authorized-manager-fixture"),[503,{code:"unavailable"}]);
  const [guestStatus,guestResult]=await call(guestBody,staffOrigin,"authorized-manager-fixture");
  assert.equal(guestStatus,200);assert.equal(Number(guestResult.record.amount),1350);
  assert.equal(files.size,4);
  // Force transaction rollback AFTER Drive has accepted the bytes.
  const orphan={...guestBody,id:randomUUID()};
  const beforeRecovery=[...files.values()].map(f=>[f,f.trashed]);
  await db.exec("alter table public.income_records add constraint simulate_failure check(id<>'"+orphan.id+"')");
  assert.notEqual((await call(orphan,staffOrigin,"authorized-manager-fixture"))[0],200);
  await db.exec("alter table public.income_records drop constraint simulate_failure");
  const proofFile=[...files.values()].find(f=>f.appProperties.nivaopsUpload===orphan.id);
  assert.ok(proofFile&&!proofFile.trashed);
  async function tick(valid=true){
    const time=String(Date.now());
    const mac=createHmac("sha256",settings.get("STAYB_DRIVE_HMAC_KEY")).update("recovery-tick:"+time).digest("hex");
    return (await edge(new Request("https://synthetic.invalid",{method:"POST",
      headers:{"x-recovery-time":time,"x-recovery-signature":valid?mac:"0".repeat(64)}}))).status;
  }
  assert.equal(await tick(),204);
  assert.ok(!proofFile.trashed);
  await db.exec("update stayb_admission_private.drive_staff_uploads set created_at=now()-interval '2 hours';update stayb_admission_private.drive_registry set due=now()-interval '2 hours'");
  assert.equal(await tick(false),403);
  assert.ok(!proofFile.trashed);
  assert.equal(await tick(),204);
  assert.equal(proofFile.trashed,true);
  assert.equal((await db.query("select phase from stayb_admission_private.drive_registry where upload=$1",[orphan.id])).rows[0].phase,"cleaned");
  await db.query("update stayb_admission_private.drive_staff_uploads set created_at=now() where id=$1",[orphan.id]);
  await assert.rejects(db.query("select public.stayb_drive_staff_finish($1,$2,$3)",[orphan.id,manager,proofFile.id]),/Reservation retired/);
  assert.equal(await tick(),204);
  for(const [file,prior] of beforeRecovery)assert.equal(file.trashed,prior);
  assert.equal((await db.query("select count(*)::int v from public.income_records")).rows[0].v,1);
  const monthly={op:"monthly-submit",id:randomUUID(),proof:pdf.toString("base64"),details:{
    name:"Synthetic monthly applicant",phone:"6000000002",emergencyName:"Synthetic contact",emergencyPhone:"+916000000003",rules:true}};
  let originalFiles=files.size;
  assert.deepEqual(await call({...monthly,details:{...monthly.details,rules:false}}),[400,{code:"invalid"}]);
  assert.equal(files.size,originalFiles);
  simulateLostCommitResponse=true;
  assert.deepEqual(await call(monthly),[503,{code:"unavailable"}]);
  assert.deepEqual(await call(monthly),[200,{ok:true}]);
  assert.deepEqual(await call({...monthly,id:randomUUID()}),[409,{code:"duplicate"}]);
  assert.equal(files.size,originalFiles+1);
  assert.deepEqual(await call({op:"monthly-read",id:monthly.id},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"monthly-read",id:monthly.id},staffOrigin,"authorized-manager-fixture"),
    [200,{type:"application/pdf",base64:pdf.toString("base64")}]);
  await db.exec("set role authenticated; set test.manager='no'");
  assert.equal((await db.query("select id,full_name,submitted_at from public.stayb_monthly_admissions")).rows.length,0);
  await db.exec("set test.manager='yes'");
  assert.equal((await db.query("select id,full_name,submitted_at from public.stayb_monthly_admissions")).rows.length,1);
  await assert.rejects(db.query("select file_id from public.stayb_monthly_admissions"),/permission denied/);
  await db.exec("reset role");
  assert.equal((await db.query("select phase from stayb_admission_private.drive_registry where upload=$1",[monthly.id])).rows[0].phase,"committed");
  console.log("PASS: monthly admission fully linked, duplicate safe, emergency details private and manager ID read verified.");
  const pic=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ9sAAAAASUVORK5CYII=","base64");
  const full={...monthly,op:"monthly-start",id:randomUUID(),photoDigest:createHash("sha256").update(pic).digest("hex"),
    details:{...monthly.details,phone:"6000000004",intake:{room:"TEST",email:"dummy@example.invalid",address:"Synthetic address",
      admissionDate:date.joining,rentDate:date.checkout,bloodGroup:"Unknown",occupation:"Studying",institution:"Synthetic",title:"Course",
      emergencyInstitution:"Synthetic",health:"Synthetic only"}}};
  const beforeFull=files.size;
  assert.deepEqual(await call(full),[200,{ok:true}]);
  assert.deepEqual(await call(full),[200,{ok:true}]);
  assert.equal(files.size,beforeFull+1);
  assert.deepEqual(await call({...full,op:"monthly-submit"}),[503,{code:"unavailable"}]);
  assert.equal((await db.query("select submitted_at from public.stayb_monthly_admissions where id=$1",[full.id])).rows[0].submitted_at,null);
  const photo={op:"monthly-photo",id:full.id,proof:pic.toString("base64")};
  assert.deepEqual(await call({...photo,proof:pdf.toString("base64")}),[400,{code:"invalid"}]);
  simulateLostCommitResponse=true;
  assert.deepEqual(await call(photo),[503,{code:"unavailable"}]);
  assert.deepEqual(await call(photo),[200,{ok:true}]);
  const result=(await db.query("select submitted_at,intake,file_id from public.stayb_monthly_admissions where id=$1",[full.id])).rows[0];
  assert.ok(result.submitted_at&&result.file_id); assert.equal(result.intake.health,"Synthetic only");
  assert.equal(files.size,beforeFull+2);
  assert.deepEqual(await call({op:"monthly-photo-read",id:full.id},staffOrigin,"ordinary-user-fixture"),[403,{code:"forbidden"}]);
  assert.deepEqual(await call({op:"monthly-photo-read",id:full.id},staffOrigin,"authorized-manager-fixture"),
    [200,{type:"image/png",base64:pic.toString("base64")}]);
  console.log("PASS: complete monthly fields and two private uploads, atomic review, safe retry and manager boundaries.");
  const oldObject="insert into storage.objects values('tenant-photos','" + org + "/proof.jpg')";
  await db.exec("set role authenticated");
  await db.exec(oldObject);
  await db.exec("reset role; update stayb_admission_private.drive_cutover set legacy_writes_blocked=true");
  await db.exec("set role authenticated");
  await assert.rejects(db.exec(oldObject),/row-level security/);
  const stillReadable=await db.query("select count(*)::int v from storage.objects");
  assert.equal(stillReadable.rows[0].v,1);
  await db.exec("insert into storage.objects values('tenant-photos','other-company/proof.jpg')");
  await db.exec("reset role");
  await assert.rejects(db.exec("insert into stayb_admission_private.request_ids values(now())"),/Refresh the booking page/);
  console.log("PASS: optional cutover blocks old StayB writes while preserving past reads and other organizations.");
  console.log("PASS: tenant attachment/replacement, role and organization boundaries, and atomic Day Guest recording/retry.");
  console.log("PASS: private invite intake, expired invite rejection, uncertain-commit retry, and authorized staff read.");
  console.log("PASS: guest submit, metadata-only persistence, duplicate and uncertain-commit recovery, manager-only download/removal, and cleanup. Real migration and Edge/bridge source; simulated Google transport, Auth and base booking schema.");
} finally {await db.close();}
