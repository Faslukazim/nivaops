// Offline UI contract: use a stable per-attempt ID and preserve the exact reviewed payload on retry.
export function prepareEarlyReceiptPayload({projection,orgId,owner,attemptId,amount,date,method,reference,reason,confirmed,today}) {
 if(owner!==true||!['provisional','extension','renewal'].includes(projection?.state)||projection?.posted||projection?.holdReason||!projection.billId||!projection.stayId||!projection.revision||!orgId||!attemptId)throw Error('Owner review required');
 const input=String(amount).trim();if(!/^\d+(?:\.\d{1,2})?$/.test(input))throw Error('Enter the actual amount received');
 const parts=input.split('.');const paise=Number(parts[0])*100+Number((parts[1]??'').padEnd(2,'0'));
 if(!Number.isSafeInteger(paise)||paise<=0||paise>(projection.state==='provisional'?Math.max(projection.extensionBalance,projection.renewalBalance):projection.due))throw Error('Check the amount received');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>today||!['upi','cash','bank'].includes(method)||!reason?.trim()||confirmed!==true)throw Error('Verify actual date, payment method and receipt');
 return Object.freeze({billId:projection.billId,stayId:projection.stayId,orgId,id:attemptId,amount:paise,date,method,reference:(reference??'').trim(),reason:reason.trim(),actualReceiptConfirmed:true,expectedRevision:projection.revision,expectedReceived:projection.received});
}


// Actual money already returned; this does not initiate any payment operation.
export function prepareVerifiedRefundPayload({projection,owner,attemptId,amount,date,method,reference,reason,confirmed,today}) {
 if(owner!==true||!['extension','renewal'].includes(projection?.state)||projection.posted||projection.holdReason||!projection.billId||!projection.stayId||!projection.orgId||!projection.revision||!attemptId||!Number.isSafeInteger(projection.refund)||projection.refund<=0)throw Error('Owner settlement review required');
 const input=String(amount).trim();if(!/^\d+(?:\.\d{1,2})?$/.test(input))throw Error('Enter the actual amount returned');
 const [whole,fraction='']=input.split('.');const paise=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 const ref=(reference??'').trim(), why=(reason??'').trim();
 if(!Number.isSafeInteger(paise)||paise<=0||paise>projection.refund)throw Error('Check the amount returned');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>today||!['upi','cash','bank'].includes(method)||!why||why.length>500||ref.length>100||(method!=='cash'&&!ref)||confirmed!==true)throw Error('Verify actual refund date, method, reference and reason');
 return Object.freeze({billId:projection.billId,stayId:projection.stayId,orgId:projection.orgId,id:attemptId,amount:paise,date,method,reference:ref,reason:why,actualRefundConfirmed:true,expectedRevision:projection.revision,expectedRefund:projection.refund});
}
