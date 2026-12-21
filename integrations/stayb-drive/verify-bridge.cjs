const fs=require('node:fs'),vm=require('node:vm'),c=require('node:crypto'),a=require('node:assert/strict');
const env=new Map([['NIVAOPS_GUEST_ID_FOLDER','dummyfolder'],['NIVAOPS_UPLOAD_KEY','test-only-key']]);
const permissions=[{type:'user',role:'owner'}]; let files=new Map(), fileCounter=0;
const platform={
  ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>env.get(k)})},
  Utilities:{Charset:{UTF_8:'utf8'},DigestAlgorithm:{SHA_256:'sha256'},computeHmacSha256Signature:(m,k)=>Array.from(c.createHmac('sha256',k).update(m).digest()),
    base64Encode:b=>Buffer.from(b).toString('base64'), computeDigest:(_,b)=>Array.from(c.createHash('sha256').update(Buffer.from(b)).digest()),base64Decode:s=>Array.from(Buffer.from(s,'base64')),newBlob:(b,t)=>({b,t})},
  ScriptApp:{getOAuthToken:()=> 'mock-oauth-token'},
  UrlFetchApp:{fetch:(url,args)=>{
    a.equal(args.followRedirects,false);
    a.equal(args.headers.Authorization,'Bearer mock-oauth-token');
    const id=new URL(url).pathname.split('/').at(-1);
    return {getResponseCode:()=>200,getBlob:()=>({getBytes:()=>files.get(id).bytes})};
  }},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
  Drive:{Files:{
    get(id){if(id==='dummyfolder')return {mimeType:'application/vnd.google-apps.folder',permissions,capabilities:{canAddChildren:true}};return files.get(id);},
    list({q}){return {files:[...files.values()].filter(f=>!f.trashed&&f.appProperties&&q.includes(f.appProperties.nivaopsUpload))}},
    create(r,b){const f={...r,id:'synthetic-test-file-'+(++fileCounter),permissions,size:String(b.b.length),bytes:b.b}; files.set(f.id,f); return f;},
    update(value,id){Object.assign(files.get(id),value)}
  }}
};
const ctx=vm.createContext(platform);vm.runInContext(fs.readFileSync(__dirname+'/Bridge.gs','utf8'),ctx);
const signed=(p)=>({...p,signature:c.createHmac('sha256','test-only-key').update([p.op,p.timestamp,p.id,p.mime,p.data].join('\n')).digest('hex')});
const invoke=p=>ctx.doPost({postData:{contents:JSON.stringify(p)}});
const start={op:'probe',timestamp:Date.now(),id:c.randomUUID(),mime:'',data:''};
a.equal(invoke({...signed(start),signature:'0'.repeat(64)}).ok,false);
a.equal(invoke(signed({...start,timestamp:start.timestamp-70000})).ok,false);
a.equal(invoke(signed(start)).ok,true);
a.equal([...files.values()][0].trashed,true);
const upload={...start,op:'upload',id:c.randomUUID(),mime:'application/pdf',data:Buffer.from('%PDF-1.4\n% synthetic only').toString('base64')};
a.equal(invoke(signed(upload)).ok,false);
env.set('NIVAOPS_ALLOW_GUEST_IDS','YES');
const first=invoke(signed(upload));
a.equal(first.ok,true);
a.equal(invoke(signed(upload)).fileId,first.fileId);
a.equal(invoke(signed({...upload,data:Buffer.from('%PDF-1.4\n% different content').toString('base64')})).code,'conflicting_retry');
a.equal(invoke(signed({...upload,id:c.randomUUID(),mime:'image/jpeg'})).ok,false);
const read={...start,op:'read',id:upload.id,data:first.fileId};
a.equal(invoke(signed(read)).base64,upload.data);
a.equal(invoke(signed({...read,id:c.randomUUID()})).ok,false);
a.equal(invoke(signed({...read,op:'trash'})).ok,true);
a.equal(invoke(signed(read)).ok,false);
permissions.push({type:'anyone',role:'reader'});
a.equal(invoke(signed({...upload,id:c.randomUUID()})).code,'destination_not_private');
console.log('PASS: signed probe, test cleanup, default-off gate, private-folder check, invalid credentials/type, stale signature, upload retry and conflicting retry.');
