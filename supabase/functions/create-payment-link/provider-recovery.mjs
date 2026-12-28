// Never trust a provider search result that doesn't prove exact correlation.
export function validateProviderLink(link, reference, expectedPaise){
 if(!link||link.reference_id!==reference||link.currency!=='INR'||link.amount!==expectedPaise||
    !/^plink_[A-Za-z0-9]+$/.test(link.id||'')||typeof link.short_url!=='string'||
    !['created','partially_paid','paid','expired','cancelled'].includes(link.status))throw Error('Provider lookup needs review');
 const url=new URL(link.short_url);
 if(url.protocol!=='https:'||!['rzp.io','razorpay.com'].includes(url.hostname))throw Error('Provider link unavailable');
 return link;
}
export function recoverExistingProviderLink(body,reference,expectedPaise){
 if(!Array.isArray(body?.payment_links))throw Error('Provider lookup unavailable');
 const matches=body.payment_links.filter(x=>x.reference_id===reference);
 if(matches.length!==1)throw Error('Provider outcome not confirmed; do not create another link yet');
 return validateProviderLink(matches[0],reference,expectedPaise);
}
