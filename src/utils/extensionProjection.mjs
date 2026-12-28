// Offline proposal: all amounts in integer paise. Original payment record and cash IDs remain immutable.
const validMoney = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => validMoney(n) && n > 0;
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const modes=new Set(['upi','cash','bank']);
export function projectExtension(s) {
  if (!s || !s.billId || !s.stayId || !s.orgId || !s.revision || !date(s.start) || !date(s.end) || s.end<=s.start || !positive(s.ordinaryGross) || !validMoney(s.extensionGross) || !validMoney(s.depositHeld) || !validMoney(s.approvedCredit) || s.approvedCredit>s.depositHeld || s.approvedCredit>s.extensionGross || !Array.isArray(s.receipts) || !['provisional','extension','renewal','voided','closed'].includes(s.state)) throw Error('Invalid extension snapshot');
  // A provisional quote has no settled deposit credit. Only an explicit final settlement consumes it.
  if (s.state==='provisional' && s.approvedCredit!==0) throw Error('Provisional deposit credit');
  if (s.state==='renewal' && s.approvedCredit!==0) throw Error('Renewal must retain deposit');
  const ids=new Set(), refs=new Set(); let total=0;
  for (const r of s.receipts) {
    if (!r.id || ids.has(r.id) || r.billId!==s.billId || r.stayId!==s.stayId || r.orgId!==s.orgId || !positive(r.amount) || !date(r.date) || !modes.has(r.method) || !['received','reversed'].includes(r.status)) throw Error('Invalid receipt audit');
    ids.add(r.id); const key=(r.reference??'').trim().replace(/\s/g,'').toLowerCase();
    if(key&&refs.has(key))throw Error('Duplicate payment reference'); if(key)refs.add(key);
    if(r.status==='received')total+=r.amount;
  }
  if (!validMoney(total)) throw Error('Invalid received total');
  const extensionNet=s.extensionGross-s.approvedCredit, renewalBalance=s.ordinaryGross-total, extensionBalance=extensionNet-total;
  const signedBalance=s.state==='renewal'?renewalBalance:s.state==='extension'||s.state==='closed'?extensionBalance:null;
  return {billId:s.billId, stayId:s.stayId,revision:s.revision,state:s.state,received:total,extensionGross:s.extensionGross,depositHeld:s.depositHeld,approvedCredit:s.approvedCredit,extensionNet,renewalBalance,extensionBalance,signedBalance,due:signedBalance==null?null:Math.max(0,signedBalance),refund:signedBalance==null?null:Math.max(0,-signedBalance),review:s.state==='provisional'||s.state==='voided',ordinaryActionAllowed:false};
}
// Transaction contract oracle, never a database write. The server must lock bill and stay, compare revision,
// enforce true owner scope, shared duplicate-reference handshake, Finance open period and provider fence.
export function recordEarlyReceipt(s, request, ctx) {
 const p=projectExtension(s);
 if(ctx?.owner!==true || ctx.orgId!==s.orgId || request.billId!==s.billId || request.stayId!==s.stayId || request.orgId!==s.orgId) throw Error('Owner scope required');
 const old=s.receipts.find(r=>r.id===request.id);
 const fields=['billId','stayId','orgId','id','amount','date','method','reference'];
 if(old){if(fields.every(k=>(old[k]??'')===(request[k]??'')))return s;throw Error('Changed replay');}
 if(p.state!=='provisional'||request.expectedRevision!==s.revision || request.expectedReceived!==p.received)throw Error('Refresh and review');
 if(!ctx.periodOpen||!ctx.providerClear||!ctx.activeStay||!ctx.noticeMatches||ctx.otherReceiptExists||request.actualReceiptConfirmed!==true||!request.id||!request.reason?.trim()||!positive(request.amount)||!date(request.date)||!date(ctx.today)||request.date>ctx.today||!modes.has(request.method))throw Error('Receipt not verified or blocked');
 if(request.amount>Math.max(p.renewalBalance,p.extensionBalance))throw Error('Amount exceeds both provisional balances');
 const next={...s,revision:ctx.newRevision,receipts:[...s.receipts,{...Object.fromEntries(fields.map(k=>[k,request[k]??''])),status:'received'}]};
 projectExtension(next);return next;
}
// Server must prove the entire requested bill set (including ordinary bills), not only return positive matches.
// Unknown/stale payload cannot silently become an ordinary collectible bill.
export function attachVerifiedProjection(records, payload) {
 const ids=records.map(r=>r.id); if(ids.some(id=>!id)||new Set(ids).size!==ids.length)throw Error('Invalid bill batch');
 if(!payload || !Array.isArray(payload.verified_bill_ids)||!Array.isArray(payload.projections)||new Set(payload.verified_bill_ids).size!==ids.length||payload.verified_bill_ids.length!==ids.length||ids.some(id=>!payload.verified_bill_ids.includes(id)))throw Error('Unverified extension bill set');
 const map=new Map();
 for(const p of payload.projections){
  const provisional=p.state==='provisional'||p.state==='voided';
  if((p.grossReceived!==undefined||p.refunded!==undefined)&&(!validMoney(p.grossReceived)||!validMoney(p.refunded)||p.grossReceived-p.refunded!==p.received))throw Error('Invalid net receipt evidence');
  if(p.holdReason && (p.holdReason!=='linked_prior_extension'||p.state!=='provisional'||!p.linkedBillId||p.linkedBillId===p.billId||
    [p.received,p.extensionGross,p.depositHeld,p.approvedCredit,p.extensionNet,p.renewalBalance,p.extensionBalance].some(v=>v!==0)))throw Error('Invalid related extension hold');
  if(!ids.includes(p.billId)||map.has(p.billId)||!p.revision||!validMoney(p.received)||!validMoney(p.extensionGross)||!validMoney(p.depositHeld)||!validMoney(p.approvedCredit)||p.approvedCredit>p.depositHeld||p.approvedCredit>p.extensionGross||p.extensionNet!==p.extensionGross-p.approvedCredit||p.extensionBalance!==p.extensionNet-p.received||!Number.isSafeInteger(p.renewalBalance)||!['provisional','extension','renewal','voided','closed'].includes(p.state)||p.ordinaryActionAllowed!==false||p.review!==provisional||p.signedBalance!==(provisional?null:p.state==='renewal'?p.renewalBalance:p.extensionBalance)||p.due!==(provisional?null:Math.max(0,p.signedBalance))||p.refund!==(provisional?null:Math.max(0,-p.signedBalance)))throw Error('Invalid extension projection');
  map.set(p.billId,p);
 }
 return records.map(r=>{const p=map.get(r.id);if(p && (r.occupancyId??r.occupancy_id)!==p.stayId)throw Error('Mismatched stay');return {...r,extensionProjection:p??null,ordinaryActionAllowed:!p};});
}
export function collectionDisposition(row) {
 const p=row.extensionProjection;
 if(!p){if(row.ordinaryActionAllowed!==true)throw Error('Unverified ordinary bill');return {kind:'ordinary',due:row.status==='unpaid'?Math.round(Number(row.amount)*100):0};}
 if(p.holdReason==='linked_prior_extension')return {kind:'review',due:0,received:0,holdReason:p.holdReason,linkedBillId:p.linkedBillId};
 if(p.review || p.signedBalance==null) return {kind:'review',due:0,received:p.received,conditionalExtensionBalance:p.extensionBalance,conditionalRenewalBalance:p.renewalBalance};
 if(p.signedBalance<0)return {kind:'refund',due:0,refund:-p.signedBalance};
 if(p.signedBalance>0)return {kind:'extension',due:p.signedBalance};
 return {kind:p.posted===false?'ready_to_finalize':'settled',due:0};
}
export function priorQueue(rows) {return rows.filter(row=>{const d=collectionDisposition(row);return d.due>0||d.kind==='review'||d.kind==='refund'||d.kind==='ready_to_finalize';});}

// The server must return one atomic snapshot for the whole scoped read. Chunking would permit mixed revisions.
export async function readProjectedRows(records, rpc) {
 if(!records.length)return [];
 const {data,error}=await rpc('stayb_extension_projection_snapshot',{bill_ids:records.map(r=>r.id)});
 if(error)throw error;
 return attachVerifiedProjection(records,data);
}
