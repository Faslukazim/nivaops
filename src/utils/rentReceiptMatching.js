const LIMIT=10000;
export const csvTemplate='Date,Credit,Reference\n';
const norm=s=>String(s??'').trim();
const header=s=>norm(s).toLowerCase().replace(/[^a-z0-9]/g,'');
const reference=s=>{const r=norm(s).replace(/\s+/g,'').toUpperCase();return /^[A-Z0-9/_-]{4,80}$/.test(r)&&!['NONE','NULL','UNKNOWN','NOREF'].includes(r)?r:'';};
function date(raw){
 let v=norm(raw);
 const dm=/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(v);
 if(dm)v=dm[3]+'-'+dm[2].padStart(2,'0')+'-'+dm[1].padStart(2,'0');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const d=new Date(v+'T00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;
}
function paise(v){
 const text=norm(v).replace(/^(?:₹\s*|INR\s+)/i,'');
 if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(text))return null;
 const n=Math.round(Number(text.replaceAll(',',''))*100);
 return Number.isSafeInteger(n)?n:null;
}
function readCsv(input){
 const txt=input.replace(/^\uFEFF/,'');
 const first=txt.split(/\r?\n/,1)[0], sep=first.includes('\t')?'\t':first.includes(';')&&!first.includes(',')?';':',';
 const rows=[];let row=[],v='',quoted=false,after=false;
 const cell=()=>{row.push(v);v='';after=false;};
 const end=()=>{cell();if(row.some(x=>x.trim()))rows.push(row);row=[];if(rows.length>LIMIT+1)throw Error('Too many rows. Export just the date you’re comparing.');};
 for(let i=0;i<txt.length;i++){
   const ch=txt[i];if(quoted){if(ch==='"'){if(txt[i+1]==='"'){v+='"';i++;}else{quoted=false;after=true;}}else v+=ch;continue;}
   if(ch===sep)cell();
   else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&txt[i+1]==='\n')i++;end();}
   else if(ch==='"'&&!v&&!after)quoted=true;
   else if(after&&ch===' ')continue;
   else if(ch==='"'||after)throw Error('CSV has an invalid quoted cell. Re-export as CSV.');
   else v+=ch;
 }
 if(quoted)throw Error('CSV has an unclosed quoted cell.');
 if(row.length||v||after)end();
 return rows;
}
export function parseBankCsv(text){
 const [h,...raw]=readCsv(text);if(!h)throw Error('CSV is empty.');
 const heads=h.map(header);
 const pick=(...names)=>heads.findIndex(x=>names.includes(x));
 const di=pick('date','transactiondate','txndate','valuedate','creditdate','settlementdate');
 const ci=pick('credit','creditamount','depositamount','deposits','amountcredited');
 const ai=pick('amount','transactionamount','netamount');
 const ri=pick('reference','referenceid','referencenumber','rrn','utr','utrnumber','upireference','transactionreference','bankreference','chequerefno','refno');
 const si=pick('direction','type','transactiontype','drcr','crdr','creditdebit');
 if(di<0||(ci<0&&(ai<0||si<0)))throw Error('Use Date and Credit columns, or Date, Amount and Direction. Add Reference or UTR if available.');
 const rows=[]; let invalid=0, skipped=0; const dates=new Set();
 for(const [n,r] of raw.entries()){
  if(r.length!==h.length){invalid++;continue;}
  const d=date(r[di]);if(!d){invalid++;continue;}dates.add(d);
  if(ci>=0&&!norm(r[ci])){skipped++;continue;}
  if(ci<0){
    const side=header(r[si]);
    if(['dr','debit','out','withdrawal'].includes(side)){skipped++;continue;}
    if(!['cr','credit','in','deposit'].includes(side)){invalid++;continue;}
  }
  const amount=paise(r[ci>=0?ci:ai]);
  if(amount===null||amount<0){invalid++;continue;}if(amount===0){skipped++;continue;}
  rows.push({key:n+2,date:d,amount,reference:reference(r[ri])});
 }
 return {rows,invalid,skipped,dates:[...dates]};
}
export function reconcileDay({day,files,receipts}){
 const bank=files.flatMap((f,ix)=>f.rows.filter(r=>r.date===day).map(r=>({...r,key:ix+':'+r.key,label:'CSV '+(ix+1)+' · row '+r.key})));
 const recorded=receipts.map(r=>({...r,key:r.id,amount:paise(r.amount),reference:reference(r.reference),method:norm(r.method)}));
 const groups=(rows)=>{const m=new Map();for(const x of rows){if(!x.reference)continue;const group=m.get(x.reference)??[];group.push(x);m.set(x.reference,group);}return m;};
 const left=groups(recorded),right=groups(bank);
 const matched=[],review=[],seen=new Set();
 for(const r of recorded){
   if(!r.reference){review.push({side:'recorded',row:r,reason:'Missing receipt reference'});continue;}
   const ls=left.get(r.reference),rs=right.get(r.reference)??[];
   if(ls.length>1||rs.length>1){review.push({side:'recorded',row:r,reason:'Reference appears more than once'});continue;}
   const b=rs[0];if(!b){review.push({side:'recorded',row:r,reason:'No matching credit in these CSVs'});continue;}
   if(r.amount===null||b.amount!==r.amount){review.push({side:'recorded',row:r,reason:'Same reference, different amount'});continue;}
   if(!r.method){review.push({side:'recorded',row:r,reason:'Payment method not recorded'});continue;}
   matched.push({receipt:r,bank:b});seen.add(b.key);
 }
 for(const b of bank){
   if(seen.has(b.key))continue;
   const ls=left.get(b.reference)??[],rs=right.get(b.reference)??[];
   review.push({side:'bank',row:b,reason:!b.reference?'Missing bank reference':
     ls.length>1||rs.length>1?'Reference appears more than once':
     !ls.length?'No matching rent receipt (may be non-rent)':
     ls[0].amount!==b.amount?'Same reference, different amount':'Payment method needs review'});
 }
 return {matched,review,bank,recorded};
}
