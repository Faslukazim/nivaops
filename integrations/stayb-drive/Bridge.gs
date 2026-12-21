// NivaOps private Drive transport. The only callable web operation is signed POST.
function doPost(e) {
  const output = (x) => ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('NIVAOPS_UPLOAD_KEY');
  const folderId = props.getProperty('NIVAOPS_GUEST_ID_FOLDER');
  function reject() { return output({ok:false,code:'request_rejected'}); }
  if (!key || !folderId || !e || !e.postData || typeof e.postData.contents !== 'string' || e.postData.contents.length > 6992000) return reject();
  let request;
  try { request = JSON.parse(e.postData.contents); } catch (_) { return reject(); }
  if (!request || !Number.isSafeInteger(request.timestamp) || Math.abs(Date.now()-request.timestamp)>60000 ||
      typeof request.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(request.id) ||
      typeof request.signature !== 'string' || !/^[0-9a-f]{64}$/.test(request.signature) ||
      typeof request.data !== 'string' || typeof request.mime !== 'string' ||
      !['probe','upload','read','trash','recover'].includes(request.op)) return reject();
  const message = [request.op,request.timestamp,request.id,request.mime,request.data].join('\n');
  const hex = (a)=>a.map(x=>(x&255).toString(16).padStart(2,'0')).join('');
  const expected = hex(Utilities.computeHmacSha256Signature(message,key,Utilities.Charset.UTF_8));
  let difference = 0;
  for (let i=0;i<64;i++) difference |= expected.charCodeAt(i) ^ request.signature.charCodeAt(i);
  if (difference !== 0) return reject();
  if (request.op === 'probe' && (request.data || request.mime)) return reject();
  if (request.op !== 'probe' && props.getProperty('NIVAOPS_ALLOW_GUEST_IDS') !== 'YES') return reject();
  if ((request.op === 'read' || request.op === 'trash') && (request.mime || !/^[A-Za-z0-9_-]{10,150}$/.test(request.data))) return reject();
  const checks = {
    'application/pdf':['pdf',[37,80,68,70,45]],
    'image/jpeg':['jpg',[255,216,255]],
    'image/png':['png',[137,80,78,71,13,10,26,10]],
    'image/webp':['webp',[82,73,70,70]]
  };
  let bytes, type, filename, digest;
  if (request.op === 'upload') {
    if (!Object.prototype.hasOwnProperty.call(checks,request.mime) || !request.data || request.data.length>6990508 ||
      request.data.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(request.data)) return reject();
    try { bytes = Utilities.base64Decode(request.data); } catch (_) { return reject(); }
    const [ext,magic]=checks[request.mime];
    if (bytes.length>5242880 || bytes.length<16 || !magic.every((b,i)=>(bytes[i]&255)===b) ||
      (ext==='webp' && [87,69,66,80].some((b,i)=>(bytes[i+8]&255)!==b))) return reject();
    type=request.mime; filename='guest-id-'+request.id+'.'+ext;
    digest=hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes));
  }
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(4000)) return output({ok:false,code:'temporarily_busy'});
  let probeId;
  try {
    const folder=Drive.Files.get(folderId,{fields:'id,trashed,mimeType,capabilities(canAddChildren),permissions(type,role)'});
    const privateOnly = (permissions) => Array.isArray(permissions) && permissions.length===1 &&
      permissions[0].type==='user' && permissions[0].role==='owner';
    if (folder.trashed || folder.mimeType!=='application/vnd.google-apps.folder' ||
      !folder.capabilities?.canAddChildren || !privateOnly(folder.permissions)) return output({ok:false,code:'destination_not_private'});
    if(request.op==='probe') {
      const file=Drive.Files.create({name:'NivaOps signed test '+request.id,parents:[folderId]},
        Utilities.newBlob('Synthetic NivaOps connection check. No guests.','text/plain'),{fields:'id'});
      probeId=file.id;
      const check=Drive.Files.get(probeId,{fields:'parents,permissions(type,role),size'});
      if (check.parents?.length!==1 || check.parents[0]!==folderId || !privateOnly(check.permissions) || Number(check.size)!=='Synthetic NivaOps connection check. No guests.'.length)
        return output({ok:false,code:'probe_verification_failed'});
      Drive.Files.update({trashed:true},probeId);
      probeId=undefined;
      return output({ok:true,operation:'probe'});
    }
    if (request.op==='read' || request.op==='trash') {
      const f=Drive.Files.get(request.data,{fields:'id,trashed,mimeType,parents,size,permissions(type,role),appProperties'});
      if(!privateOnly(f.permissions)||f.parents?.length!==1||f.parents[0]!==folderId||
        f.appProperties?.nivaopsUpload!==request.id||!Object.prototype.hasOwnProperty.call(checks,f.mimeType)||
        !Number.isSafeInteger(Number(f.size))||Number(f.size)<16||Number(f.size)>5242880) return reject();
      if(request.op==='trash'){
        if(!f.trashed)Drive.Files.update({trashed:true},f.id);
        return output({ok:true,operation:'trash'});
      }
      if(f.trashed) return reject();
      const response=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(f.id)+'?alt=media',{
        headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}, followRedirects:false, muteHttpExceptions:true,
      });
      if(response.getResponseCode()!==200) return output({ok:false,code:'download_failed'});
      const b=response.getBlob().getBytes();
      if(b.length!==Number(f.size) || hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,b))!==f.appProperties?.nivaopsDigest)
        return output({ok:false,code:'download_failed'});
      return output({ok:true,type:f.mimeType,base64:Utilities.base64Encode(b)});
    }
    const q="'"+folderId+"' in parents and trashed = false and appProperties has { key='nivaopsUpload' and value='"+request.id+"' }";
    const page=Drive.Files.list({q,fields:'nextPageToken,incompleteSearch,files(id,parents,mimeType,size,permissions(type,role),appProperties)',pageSize:2});
    if(page.nextPageToken || page.incompleteSearch || !Array.isArray(page.files)) return reject();
    const previous=page.files;
    if(request.op==='recover'){
      if(request.mime || !/^[a-f0-9]{64}$/.test(request.data) || previous.length>1) return reject();
      const f=previous[0];
      if(f){
        if(!privateOnly(f.permissions)||f.parents?.length!==1||f.parents[0]!==folderId||
           f.appProperties?.nivaopsUpload!==request.id||f.appProperties?.nivaopsDigest!==request.data||
           f.appProperties?.nivaopsRecovery!=='v1') return reject();
        Drive.Files.update({trashed:true},f.id);
      }
      return output({ok:true,operation:'recover'});
    }
    if(previous.length) {
      const f=previous[0];
      if(previous.length!==1 || !privateOnly(f.permissions) || f.appProperties?.nivaopsDigest!==digest || f.mimeType!==type || Number(f.size)!==bytes.length)
        return output({ok:false,code:'conflicting_retry'});
      return output({ok:true,fileId:f.id,byteSize:bytes.length});
    }
    let created;
    try {
      created=Drive.Files.create({name:filename,parents:[folderId],mimeType:type,
        appProperties:{nivaopsUpload:request.id,nivaopsDigest:digest,nivaopsRecovery:'v1'}},Utilities.newBlob(bytes,type,filename),{fields:'id,size,mimeType,parents,permissions(type,role)'});
      if(!privateOnly(created.permissions)||created.parents?.length!==1||created.parents[0]!==folderId||Number(created.size)!==bytes.length||created.mimeType!==type) throw new Error('file_verification');
      return output({ok:true,fileId:created.id,byteSize:bytes.length});
    } catch (_) { if(created?.id) Drive.Files.update({trashed:true},created.id); return output({ok:false,code:'upload_failed'}); }
  } catch (_) { return output({ok:false,code:'drive_unavailable'}); }
  finally { try { if(probeId) Drive.Files.update({trashed:true},probeId); } finally { lock.releaseLock(); } }
}

// Install as a five-minute time trigger from the Apps Script editor.
function recoverStayBUpload() {
  const props=PropertiesService.getScriptProperties();
  const key=props.getProperty('NIVAOPS_UPLOAD_KEY');
  if(!key||props.getProperty('NIVAOPS_ALLOW_GUEST_IDS')!=='YES')return;
  const time=String(Date.now());
  const mac=Utilities.computeHmacSha256Signature('recovery-tick:'+time,key,Utilities.Charset.UTF_8)
    .map(x=>(x&255).toString(16).padStart(2,'0')).join('');
  const result=UrlFetchApp.fetch('https://drlkmfhpthhkvnljuprm.supabase.co/functions/v1/stayb-drive-id',{
    method:'post',followRedirects:false,muteHttpExceptions:true,
    headers:{'x-recovery-time':time,'x-recovery-signature':mac}
  });
  if(result.getResponseCode()!==204)throw new Error('Recovery unavailable');
}

// Run once in the private editor. Never reuse the archived test folder.
function prepareStayBProduction() {
  const p=PropertiesService.getScriptProperties();

  const lock=LockService.getScriptLock();
  lock.waitLock(5000);
  try{
    if(!p.getProperty('NIVAOPS_GUEST_ID_FOLDER')){
      const folder=Drive.Files.create({name:'StayB Private Guest IDs - Production',
        mimeType:'application/vnd.google-apps.folder',appProperties:{staybProduction:'v1'}},null,{fields:'id'});
      p.setProperty('NIVAOPS_GUEST_ID_FOLDER',folder.id);
    }
    const folder=Drive.Files.get(p.getProperty('NIVAOPS_GUEST_ID_FOLDER'),{
      fields:'appProperties,permissions(type,role),trashed,capabilities(canAddChildren)'});
    if(folder.trashed||folder.appProperties?.staybProduction!=='v1'||!folder.capabilities?.canAddChildren||
       folder.permissions?.length!==1||folder.permissions[0].role!=='owner')throw Error('Unexpected folder');
    if(!p.getProperty('NIVAOPS_UPLOAD_KEY')){
      const seed=Array.from({length:4},()=>Utilities.getUuid()).join('');
      p.setProperty('NIVAOPS_UPLOAD_KEY',Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,seed,Utilities.Charset.UTF_8)
        .map(x=>(x&255).toString(16).padStart(2,'0')).join(''));
    }
  } finally {lock.releaseLock();}
}
