// Preview only. Do not enable the portal flag until signed Drive transport and staff reads pass end-to-end.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
const BOOKING_ORIGIN = "https://book.staybhostels.in";
const STAFF_ORIGINS = new Set(["https://nivaops.vercel.app","https://app.nivaops.com"]);
const maxBytes=5*1024*1024;
const maxBody=7_000_000;
const idPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const types={
  "image/jpeg":[255,216,255],"image/png":[137,80,78,71,13,10,26,10],
  "image/webp":[82,73,70,70],"application/pdf":[37,80,68,70,45],
};
const hex=(buf:ArrayBuffer)=>Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,"0")).join("");
const enc=new TextEncoder();
function identify(bytes:Uint8Array){
  for(const [type,magic] of Object.entries(types)){
    if(!magic.every((b,i)=>bytes[i]===b))continue;
    if(type==="image/webp"&&[87,69,66,80].some((b,i)=>bytes[i+8]!==b))continue;
    return type;
  }
  throw new RequestError("invalid",400);
}
class RequestError extends Error{
  constructor(readonly code:string,readonly status:number){super(code);}
}
async function readBody(req:Request,n:number){
  if(Number(req.headers.get("content-length"))>n)throw new RequestError("invalid",400);
  const reader=req.body?.getReader();
  const chunks=[];
  let size=0;
  try{
    if(!reader)throw new RequestError("invalid",400);
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>n){await reader.cancel();throw new RequestError("invalid",400);}
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let off=0;
    for(const chunk of chunks){bytes.set(chunk,off);off+=chunk.length;}
    const data=JSON.parse(new TextDecoder().decode(bytes));
    if(!data||typeof data!=="object"||Array.isArray(data))throw Error();
    return data;
  }catch{throw new RequestError("invalid",400);}
}
async function validatedProof(proof:unknown){
  if(typeof proof!=="string"||proof.length>6_990_508||proof.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(proof))
    throw new RequestError("invalid",400);
  let bytes:Uint8Array;
  try{bytes=Uint8Array.from(atob(proof),c=>c.charCodeAt(0));}catch{throw new RequestError("invalid",400);}
  if(bytes.length<16||bytes.length>maxBytes)throw new RequestError("invalid",400);
  return {proof,bytes,mime:identify(bytes),digest:hex(await crypto.subtle.digest("SHA-256",bytes))};
}
async function drive(op:string,id:string,mime="",data=""){
  const url=new URL(Deno.env.get("STAYB_DRIVE_ENDPOINT")||"https://invalid.invalid");
  const key=Deno.env.get("STAYB_DRIVE_HMAC_KEY")||"";
  if(url.origin!=="https://script.google.com" || !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname) || url.search || url.hash ||
    url.username || url.password || !/^[a-f0-9]{64}$/.test(key))throw new RequestError("unavailable",503);
  const timestamp=Date.now();
  const signingKey=await crypto.subtle.importKey("raw",enc.encode(key),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=hex(await crypto.subtle.sign("HMAC",signingKey,enc.encode([op,timestamp,id,mime,data].join("\n"))));
  const signal=AbortSignal.timeout(30000);
  let r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({op,timestamp,id,mime,data,signature}),redirect:"manual",signal});
  if([302,303].includes(r.status)){
    const output=new URL(r.headers.get("location")||"",url);
    if(output.origin!=="https://script.googleusercontent.com"||output.username||output.password)
      throw new RequestError("unavailable",503);
    r=await fetch(output,{redirect:"error",signal});
  }
  if(!r.ok||!r.headers.get("content-type")?.includes("application/json"))throw new RequestError("unavailable",503);
  const result=await r.json();
  if(!result?.ok)throw new RequestError("unavailable",503);
  return result;
}

async function recover(req:Request){
  const key=Deno.env.get("STAYB_DRIVE_HMAC_KEY")||"";
  const timestamp=req.headers.get("x-recovery-time")||"";
  const signature=req.headers.get("x-recovery-signature")||"";
  if(!/^[a-f0-9]{64}$/.test(key)||!/^\d{13}$/.test(timestamp)||
     Math.abs(Date.now()-Number(timestamp))>60000||!/^[a-f0-9]{64}$/.test(signature))return 403;
  const signer=await crypto.subtle.importKey("raw",enc.encode(key),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const mac=Uint8Array.from(signature.match(/../g)!,s=>parseInt(s,16));
  if(!await crypto.subtle.verify("HMAC",signer,mac,enc.encode("recovery-tick:"+timestamp)))return 403;
  const service=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await service.rpc("stayb_drive_recovery",{p_ack:null});
  if(error||!data)return 503;
  if(!data.upload)return 204;
  if(!idPattern.test(data.upload)||!/^[a-f0-9]{64}$/.test(data.digest))return 503;
  const result=await drive("recover",data.upload,"",data.digest);
  if(result.operation!=="recover")return 503;
  const ack=await service.rpc("stayb_drive_recovery",{p_ack:data.upload});
  return ack.error?503:204;
}

Deno.serve(async req=>{
  const origin=req.headers.get("Origin")||"";
  const headers=new Headers({"Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"});
  const isGuest=origin===BOOKING_ORIGIN;
  const allowed=isGuest||STAFF_ORIGINS.has(origin);
  if(allowed){
    headers.set("Access-Control-Allow-Origin",origin);
    headers.set("Access-Control-Allow-Headers","authorization,apikey,content-type,x-client-info");
    headers.set("Access-Control-Allow-Methods","POST,OPTIONS");
  }
  const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
  if(!origin && req.method==="POST" && req.headers.has("x-recovery-time") &&
      Deno.env.get("STAYB_DRIVE_SHORT_STAY_ENABLED")==="true"){
    return new Response(null,{status:await recover(req).catch(()=>503),headers});
  }
  if(!allowed)return reply({code:"forbidden"},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return reply({code:"method"},405);
  if(Deno.env.get("STAYB_DRIVE_SHORT_STAY_ENABLED")!=="true")return reply({code:"unavailable"},503);
  try{
    const endpoint=Deno.env.get("SUPABASE_URL")!;
    const service=createClient(endpoint,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
    const authorization=req.headers.get("Authorization")||"";
    const caller=isGuest?null:createClient(endpoint,Deno.env.get("SUPABASE_ANON_KEY")!,
      {global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});
    let actor="";
    if(caller){
      if(!/^Bearer [^ ]+$/.test(authorization))throw new RequestError("forbidden",403);
      const {data:user,error:authError}=await caller.auth.getUser(authorization.slice(7));
      if(authError||!user.user)throw new RequestError("forbidden",403);
      actor=user.user.id;
    }
    const body=await readBody(req,maxBody);
    if(typeof body.id!=="string"||!idPattern.test(body.id))throw new RequestError("invalid",400);
    if(isGuest){
      if(body.op==="monthly-submit")return reply({code:"refresh_form"},410);
      if(!["submit","invite-submit","monthly-start","monthly-photo"].includes(body.op))throw new RequestError("forbidden",403);
      if(body.op==="monthly-photo"){
        const {proof,bytes,mime,digest}=await validatedProof(body.proof);
        if(!mime.startsWith("image/"))throw new RequestError("invalid",400);
        const check=await service.rpc("stayb_monthly_photo_prepare",{p_id:body.id,p_digest:digest});
        if(check.error?.code==="22023")throw new RequestError("invalid",400);
        if(check.error)throw new RequestError("unavailable",503);
        if(check.data?.saved===true)return reply({ok:true});
        const photo=check.data?.upload;
        if(typeof photo!=="string"||!idPattern.test(photo))throw new RequestError("unavailable",503);
        const upload=await drive("upload",photo,mime,proof);
        if(typeof upload.fileId!=="string"||!/^[A-Za-z0-9_-]{10,150}$/.test(upload.fileId)||upload.byteSize!==bytes.length)
          throw new RequestError("unavailable",503);
        const result=await service.rpc("stayb_monthly_photo_finish",{p_id:body.id,p_upload:photo,p_file:upload.fileId});
        if(result.error||result.data!==true)throw new RequestError("unavailable",503);
        return reply({ok:true});
      }
      const { details }=body;
      if(!details||typeof details!=="object"||Array.isArray(details))throw new RequestError("invalid",400);
      const {proof,bytes,mime,digest}=await validatedProof(body.proof);
      if(body.op==="monthly-start"){
        for(const [k,limit] of [["name",100],["phone",10],["emergencyName",100],["emergencyPhone",16]] as const)
          if(typeof details[k]!=="string"||details[k].length>limit)throw new RequestError("invalid",400);
        if(details.rules!==true)throw new RequestError("invalid",400);
        if(typeof body.photoDigest!=="string"||!/^[a-f0-9]{64}$/.test(body.photoDigest)||
          !details.intake||typeof details.intake!=="object"||Array.isArray(details.intake)||JSON.stringify(details.intake).length>4200)
          throw new RequestError("invalid",400);
        const required=["room","email","address","admissionDate","rentDate","bloodGroup","occupation","institution","title","emergencyInstitution","health"];
        if(required.some(k=>typeof details.intake[k]!=="string"||!details.intake[k].trim()))
          throw new RequestError("invalid",400);
        const check=await service.rpc("stayb_monthly_full_prepare",{
          p_id:body.id,p_name:details.name,p_phone:details.phone,p_emergency_name:details.emergencyName,
          p_emergency_phone:details.emergencyPhone,p_rules:true,p_digest:digest,
          p_photo_digest:body.photoDigest,p_intake:details.intake});
        if(check.error){
          if(["22023","22007","22008"].includes(check.error.code))return reply({code:"invalid"},400);
          if(check.error.code==="23505")return reply({code:"duplicate"},409);
          if(check.error.code==="55P03")return reply({code:"busy"},409);
          throw new RequestError("unavailable",503);
        }
        if(check.data==="saved")return reply({ok:true});
        if(check.data!=="ready")throw new RequestError("unavailable",503);
        const upload=await drive("upload",body.id,mime,proof);
        if(typeof upload.fileId!=="string"||!/^[A-Za-z0-9_-]{10,150}$/.test(upload.fileId)||upload.byteSize!==bytes.length)
          throw new RequestError("unavailable",503);
        const result=await service.rpc("stayb_monthly_stage_id",{p_id:body.id,p_file:upload.fileId});
        if(result.error||result.data!==true)throw new RequestError("unavailable",503);
        return reply({ok:true});
      }
      if(body.op==="invite-submit"){
        if(typeof details.name!=="string"||details.name.length>100||typeof details.phone!=="string"||
          details.phone.length!==10||details.rules!==true)throw new RequestError("invalid",400);
        const check=await service.rpc("stayb_drive_invite_prepare",{p_invite:body.id,p_name:details.name,
          p_phone:details.phone,p_rules:true,p_digest:digest});
        if(check.error){
          if(check.error.code==="22023")return reply({code:"invalid"},400);
          if(check.error.code==="23505")return reply({code:"duplicate"},409);
          throw new RequestError("unavailable",503);
        }
        if(check.data?.saved===true)return reply({ok:true});
        const upload=check.data?.upload;
        if(typeof upload!=="string"||!idPattern.test(upload))throw new RequestError("unavailable",503);
        const uploaded=await drive("upload",upload,mime,proof);
        if(typeof uploaded.fileId!=="string"||!/^[A-Za-z0-9_-]{10,150}$/.test(uploaded.fileId)||uploaded.byteSize!==bytes.length)
          throw new RequestError("unavailable",503);
        const finish=await service.rpc("stayb_drive_invite_finish",{p_invite:body.id,p_upload:upload,p_file:uploaded.fileId});
        if(finish.error||finish.data!==true)throw new RequestError("unavailable",503);
        return reply({ok:true});
      }
      for(const [k,limit] of [["kind",8],["resident",100],["mobile",10],["joining",10]] as const)
        if(typeof details[k]!=="string"||details[k].length>limit)throw new RequestError("invalid",400);
      if(!details.info||typeof details.info!=="object"||JSON.stringify(details.info).length>1024)
        throw new RequestError("invalid",400);
      const check=await service.rpc("stayb_drive_short_prepare",{p_id:body.id,p_kind:details.kind,
        p_joining:details.joining,p_resident:details.resident,p_mobile:details.mobile,p_info:details.info,p_digest:digest});
      if(check.error){
        const c=check.error.code;
        if(c==="PST01")return reply({code:"existing_booking"},409);
        if(c==="23505")return reply({code:"duplicate"},409);
        if(c==="22023"||c==="22007"||c==="22008")return reply({code:"invalid"},400);
        if(c==="55P03")return reply({code:"busy"},409);
        return reply({code:"unavailable"},503);
      }
      if(check.data==="saved")return reply({ok:true});
      if(check.data!=="ready")throw new RequestError("unavailable",503);
      const uploaded=await drive("upload",body.id,mime,proof);
      if(typeof uploaded.fileId!=="string"||!/^[A-Za-z0-9_-]{10,150}$/.test(uploaded.fileId)||uploaded.byteSize!==bytes.length)
        throw new RequestError("unavailable",503);
      const finish=await service.rpc("stayb_drive_short_finish",{p_id:body.id,p_file_id:uploaded.fileId});
      // Keep a stable upload ID for uncertain commits; do not trash a file that may already be referenced.
      if(finish.error?.code==="PST01")return reply({code:"existing_booking"},409);
      if(finish.error?.code==="23505")return reply({code:"duplicate"},409);
      if(finish.error||finish.data!=="saved")throw new RequestError("unavailable",503);
      return reply({ok:true});
    }

    if(!caller)throw new RequestError("forbidden",403);
    if(body.op==="staff-submit"){
      if(!["tenant","day_guest"].includes(body.kind)||typeof body.target!=="string"||!idPattern.test(body.target)||
         !body.details||typeof body.details!=="object"||Array.isArray(body.details)||JSON.stringify(body.details).length>1600)
        throw new RequestError("invalid",400);
      const {proof,bytes,mime,digest}=await validatedProof(body.proof);
      const check=await service.rpc("stayb_drive_staff_prepare",{p_id:body.id,p_actor:actor,p_kind:body.kind,
        p_target:body.target,p_digest:digest,p_payload:body.details});
      if(check.error){
        if(check.error.code==="42501")return reply({code:"forbidden"},403);
        if(check.error.code==="23505")return reply({code:"duplicate"},409);
        if(["22023","22007","22008"].includes(check.error.code))return reply({code:"invalid"},400);
        throw new RequestError("unavailable",503);
      }
      let file=null;
      if(check.data==="ready"){
        const uploaded=await drive("upload",body.id,mime,proof);
        if(typeof uploaded.fileId!=="string"||!/^[A-Za-z0-9_-]{10,150}$/.test(uploaded.fileId)||uploaded.byteSize!==bytes.length)
          throw new RequestError("unavailable",503);
        file=uploaded.fileId;
      }else if(check.data!=="saved")throw new RequestError("unavailable",503);
      const finish=await service.rpc("stayb_drive_staff_finish",{p_id:body.id,p_actor:actor,p_file:file});
      if(finish.error||!finish.data?.path)throw new RequestError("unavailable",503);
      return reply(finish.data);
    }
    if(!["read","remove","invite-read","staff-read","monthly-read","monthly-photo-read"].includes(body.op))throw new RequestError("forbidden",403);
    const ref=body.op==="invite-read"
      ? await caller.rpc("stayb_drive_invite_ref",{p_invite:body.id})
      : body.op==="monthly-photo-read" ? await caller.rpc("stayb_monthly_photo_ref",{p_id:body.id})
      : body.op==="monthly-read" ? await caller.rpc("stayb_monthly_drive_ref",{p_id:body.id})
      : body.op==="staff-read" ? await caller.rpc("stayb_drive_staff_ref",{p_upload:body.id})
      : await caller.rpc("stayb_short_drive_ref",{p_request:body.id});
    if(ref.error)throw new RequestError(ref.error.code==="42501"?"forbidden":"unavailable",ref.error.code==="42501"?403:503);
    if(!ref.data?.upload)return reply({code:"missing"},404);
    if(body.op!=="remove"){
      const file=await drive("read",ref.data.upload,"",ref.data.file);
      if(!Object.hasOwn(types,file.type)||typeof file.base64!=="string"||file.base64.length>6_990_508)
        throw new RequestError("unavailable",503);
      return reply({type:file.type,base64:file.base64});
    }
    await drive("trash",ref.data.upload,"",ref.data.file);
    const removed=await service.rpc("stayb_drive_short_mark_removed",{p_request:body.id,p_upload:ref.data.upload});
    if(removed.error)throw new RequestError("unavailable",503);
    return reply({removed:true});
  }catch(e){
    if(e instanceof RequestError)return reply({code:e.code},e.status);
    return reply({code:"unavailable"},503);
  }
});
