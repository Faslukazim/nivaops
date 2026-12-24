const utf8=new TextEncoder();
const result=(status)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
const digits=s=>typeof s==='string'?s.replace(/\D/g,''):'';
async function digest(client,key){
 const k=await crypto.subtle.importKey('raw',utf8.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=await crypto.subtle.sign('HMAC',k,utf8.encode('stayb-website-client:'+client));
 return Array.from(new Uint8Array(sig),b=>b.toString(16).padStart(2,'0')).join('');
}
export function validPayload(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 const name=typeof input.name==='string'?input.name.trim().replace(/[ ]+/g,' '):'';
 const raw=typeof input.phone==='string'?input.phone.trim():'';
 let phone=digits(raw);
 if(/^[6-9]\d{9}$/.test(phone))phone='91'+phone;
 const date=input.date, beds=input.beds, type=input.type, split=input.split;
 const stay_type=input.stay_type===undefined?'monthly':input.stay_type, checkout_date=input.checkout_date;
 if(!['monthly','short'].includes(stay_type)||(stay_type==='monthly'&&checkout_date!=null))return null;
 if(!/^[\p{L}\p{M}][\p{L}\p{M} .’'-]{1,79}$/u.test(name) || !/^\+?[\d ()-]{10,22}$/.test(raw) ||
    !/^[1-9]\d{9,14}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date??'') ||
    !Number.isInteger(beds)||beds<1||beds>103||!['ac','nonac','any'].includes(type)||typeof split!=='boolean')return null;
 const d=new Date(date+'T00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return null;
 if(stay_type==='short'){
   if(typeof checkout_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(checkout_date))return null;
   const end=new Date(checkout_date+'T00:00Z');
   const duration=(end-d)/86400000;
   if(!Number.isFinite(end.getTime())||end.toISOString().slice(0,10)!==checkout_date||duration<1||duration>365)return null;
 }
 return {name,phone,date,beds,type,split,stay_type,...(stay_type==='short'?{checkout_date}:{})};
}
export async function websiteIntake(req,{authenticate,loadSecret,backend,fetcher}){
 if(req.method!=='POST')return result(405);
 try{
   const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
   if(!token||!await authenticate(token))return result(403);
 }catch{return result(403);}
 const key=loadSecret(), url=backend();
 if(!key||!url)return result(503);
 const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
 try{
   const raw=await req.text();
   if(utf8.encode(raw).length>2200)return result(413);
   const data=JSON.parse(raw);
   if(data?.health===true){
     const r=await fetcher(url+'/rest/v1/stayb_followups?select=id&limit=0',{headers,signal:AbortSignal.timeout(3500)});
     return result(r.ok?204:503);
   }
   const clean=validPayload(data);
   const client=typeof data?.client==='string'?data.client:'';
   if(!clean||!/^[:.a-f\d]{3,45}$/i.test(client))return result(400);
   const clientHash=await digest(client,key);
   const short=clean.stay_type==='short';
   const r=await fetcher(url+'/rest/v1/rpc/stayb_record_website_enquiry'+(short?'_v2':''),{
     headers,method:'POST',signal:AbortSignal.timeout(4500),
     body:JSON.stringify({p_name:clean.name,p_phone:clean.phone,p_date:clean.date,p_beds:clean.beds,
                         p_type:clean.type,p_split:clean.split,p_digest:clientHash,...(short?{p_stay_type:'short',p_checkout_date:clean.checkout_date}:{})})
   });
   if(!r.ok)return result(503);
   const state=await r.json();
   return result(state==='accepted'?202:state==='rate'?429:state==='invalid'?400:503);
 }catch{return result(503);}
}
