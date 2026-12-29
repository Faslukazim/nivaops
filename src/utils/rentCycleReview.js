const parse = value => {
 const m=typeof value==='string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
 if (!m) return null;
 const d=new Date(Date.UTC(Number(m[1]),Number(m[2])-1,Number(m[3])));
 return d.toISOString().slice(0,10)===value?d:null;
};
const iso = d => d.toISOString().slice(0,10);
const validDay=d=>Number.isInteger(Number(d))&&Number(d)>=1&&Number(d)<=30;
const dayAt=(d,day,offset=0)=>{
 const year=d.getUTCFullYear(),month=d.getUTCMonth()+offset;
 const last=new Date(Date.UTC(year,month+1,0)).getUTCDate();
 return new Date(Date.UTC(year,month,Math.min(Number(day),last)));
};
export function renewalBefore(date,day){
 const d=parse(date); if(!d||!validDay(day))return '';
 const r=dayAt(d,day); return iso(r>=d?dayAt(d,day,-1):r);
}
export function renewalOnOrAfter(today,day){
 const d=parse(today); if(!d||!validDay(day))return '';
 const r=dayAt(d,day);return iso(r<d?dayAt(d,day,1):r);
}
export function rentCycleBridge({start,oldDay,newDay,rent}){
 const d=parse(start),r=Number(rent);
 if(!d||!validDay(oldDay)||!validDay(newDay)||dayAt(d,oldDay).getTime()!==d.getTime()||Number(oldDay)===Number(newDay)||!Number.isFinite(r)||r<=0)return null;
 const same=dayAt(d,newDay),end=same>=d?same:dayAt(d,newDay,1);
 const nights=(end-d)/86400000;
 return {start,end:iso(end),nights,amount:Math.round(r*nights/30*100)/100,sameMonth:d.getUTCMonth()===end.getUTCMonth()};
}
export function currentCoverage(today,day){
 const d=parse(today);if(!d||!validDay(day))return null;
 const first=dayAt(d,day),next=dayAt(d,day,1);
 return first<=d?{start:iso(first),end:iso(next)}:null;
}
export function verifiedCycleBill(rows,stay,today,rent){
 if(!Array.isArray(rows)||!stay||!parse(today))return null;
 const month=today.slice(0,7);
 if(rows.some(row=>row.occupancy_id===stay&&row.month>month))return null;
 const bills=rows.filter(row=>row.occupancy_id===stay&&row.month===month);
 if(bills.length!==1)return null;
 const b=bills[0];
 return b.status==='paid'&&b.id&&b.paid_at&&b.amount_collected!=null&&b.receipt_method
   && Number(b.amount_collected)+Number(b.partial_total||0)>=Number(rent)&&Number(rent)>0 ? b:null;
}
