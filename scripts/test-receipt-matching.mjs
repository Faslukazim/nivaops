import assert from 'node:assert/strict';
import {parseBankCsv,reconcileDay} from '../src/utils/rentReceiptMatching.js';
const day='2026-12-20';
const one=parseBankCsv('\uFEFFDate,Credit,Reference\r\n20/12/2026,"7,500.00",ABC123\r\n20-12-2026,1000,DUP123\r\n20-12-2026,1000,DUP123\r\n19-12-2026,7500,ABC123\r\n20-12-2026,,DEBIT\r\n20-12-2026,"1,20,000",MISMATCH\r\n20-12-2026,300,OTHER1\r\n20-12-2026,25,N/A\r\n20-12-2026,abc,BADREF');
assert.equal(one.invalid,1);assert.equal(one.skipped,1);
const two=parseBankCsv('Txn Date;Amount;CR/DR;UTR\n2026-12-20;50;DR;XDEBIT\n2026-12-20;75;CR;ATLEAST4');
assert.equal(two.rows.length,1);
const rec=(id,amount,reference,method='UPI')=>({id,amount,reference,method});
const result=reconcileDay({day,files:[one,two],receipts:[rec('1',7500,'abc123'),rec('2',1000,'DUP123'),rec('3',50,''),
 rec('4',999,'MISMATCH'),rec('5',75,'ATLEAST4',null),rec('6',300,'UNMATCHED')]});
assert.equal(result.matched.length,1);assert.equal(result.matched[0].receipt.id,'1');
for(const phrase of ['more than once','different amount','Missing receipt reference','No matching credit','may be non-rent','Payment method not recorded','Missing bank reference']){
  assert(result.review.some(x=>x.reason.includes(phrase)),phrase);
}
assert.throws(()=>parseBankCsv('Date,Amount\n2026-12-20,100'),/Direction/);
assert.throws(()=>parseBankCsv('Date,Credit,Reference\n2026-12-20,"100'),/unclosed/);
console.log('Passed CSV layouts, bank-side debit skipping, exact unique refs, missing data, duplicates and amount discrepancies.');
