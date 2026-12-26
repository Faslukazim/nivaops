import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getVercelOidcToken } from '@vercel/oidc';
import * as legacy from '../legacy.mjs';
import { route } from '../route.mjs';

async function relay(body,endpoint='whatsapp-reply') {
  const jwt = await getVercelOidcToken();
  const r = await fetch('https://drlkmfhpthhkvnljuprm.supabase.co/functions/v1/'+endpoint, {
    method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(14000),redirect:'error'
  });
  if (!r.ok) console.error('StayB relay status', r.status);
  return r.status;
}
export const GET = legacy.GET;
export async function POST(req) {
  const key = process.env.META_APP_SECRET;
  if(!key) return new Response(null,{status:503});
  const sig = req.headers.get('x-hub-signature-256') || '';
  if(!/^sha256=[a-f0-9]{64}$/.test(sig)) return new Response(null,{status:403});
  const raw = Buffer.from(await req.arrayBuffer());
  const sign = data=>createHmac('sha256',key).update(data).digest();
  if(!timingSafeEqual(sign(raw),Buffer.from(sig.slice(7),'hex'))) return new Response(null,{status:403});
  let data;
  try {data=JSON.parse(raw.toString())} catch {return new Response(null,{status:400})}
  const {others,senders,commands,events}=route(data);
  // Never relay recipient numbers, names or error descriptions with receipts.
  const receipts=events.map(({id,time,status,code,recipient})=>({id,time,status,code,
    owner:createHash('sha256').update(recipient).digest('hex')===
      '7a323a5885f9ced020c563a9bf188c71cb7c0238c4f1f9a733fef4597b35caa2'}));
  let ok=true;
  for(let i=0;i<receipts.length;i+=100){
    try{if((await relay({events:receipts.slice(i,i+100)},'stayb-owner-delivery'))!==204)ok=false}
    catch{ok=false}
  }
  if(others.length) {
    const body=JSON.stringify({...data,entry:others});
    const headers=new Headers(req.headers);
    headers.delete('content-length');
    headers.set('x-hub-signature-256','sha256='+sign(body).toString('hex'));
    const res=await legacy.POST(new Request(req.url,{method:'POST',headers,body}));
    ok=res.ok&&ok;
  }
  for(const from of senders) {
    const status=await relay({from});
    if(status>=400) ok=false;
  }
  for (const command of commands) {
    if ((await relay(command))>=400) ok=false;
  }
  return new Response(null,{status:ok?200:503});
}
