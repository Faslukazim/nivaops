import assert from 'node:assert/strict';
import {validateProviderLink,recoverExistingProviderLink} from '../../supabase/functions/create-payment-link/provider-recovery.mjs';
const link={reference_id:'ref-1',currency:'INR',amount:750000,id:'plink_Test1',short_url:'https://rzp.io/i/synthetic',status:'created'};
assert.equal(recoverExistingProviderLink({payment_links:[link]},'ref-1',750000),link);
for(const body of [{payment_links:[]},{payment_links:[link,link]},{payment_links:[{...link,amount:750001}]},{payment_links:[{...link,short_url:'https://example.com/test'}]},{payment_links:[{...link,reference_id:'ref-2'}]}])assert.throws(()=>recoverExistingProviderLink(body,'ref-1',750000));
assert.equal(validateProviderLink({...link,status:'paid'},'ref-1',750000).status,'paid');
console.log('PASS unique exact provider recovery, no network');
