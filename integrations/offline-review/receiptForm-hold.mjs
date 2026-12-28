// Offline UI contract: use a stable per-attempt ID and preserve the exact reviewed payload on retry.
export function prepareEarlyReceiptPayload({projection,orgId,owner,attemptId,amount,date,method,reference,reason,confirmed,today}) {
 if(owner!==true||projection?.state!=='provisional'||projection?.holdReason||!projection.billId||!projection.stayId||!projection.revision||!orgId||!attemptId)throw Error('Owner review required');
 const input=String(amount).trim();if(!/^\d+(?:\.\d{1,2})?$/.test(input))throw Error('Enter the actual amount received');
 const parts=input.split('.');const paise=Number(parts[0])*100+Number((parts[1]??'').padEnd(2,'0'));
 if(!Number.isSafeInteger(paise)||paise<=0||paise>Math.max(projection.extensionBalance,projection.renewalBalance))throw Error('Check the amount received');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>today||!['upi','cash','bank'].includes(method)||!reason?.trim()||confirmed!==true)throw Error('Verify actual date, payment method and receipt');
 return Object.freeze({billId:projection.billId,stayId:projection.stayId,orgId,id:attemptId,amount:paise,date,method,reference:(reference??'').trim(),reason:reason.trim(),actualReceiptConfirmed:true,expectedRevision:projection.revision,expectedReceived:projection.received});
}
