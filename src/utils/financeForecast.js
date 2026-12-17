// Only project frequent, unscheduled purchases. Monthly supplier bills,
 // one-off repairs and bulk firewood are already included at booked cost.
export function financeForecast(totals,today,accruals=[]) {
  const [year,month,day]=today.split('-').map(Number);
  const left=new Date(Date.UTC(year,month,0)).getUTCDate()-day;
  const routine=totals.expenses.filter(e=>!e.opening && !e.scheduled &&
    (e.category==='cleaning' || (['food','kitchen'].includes(e.category) &&
    /\b(breakfast|gas|lpg|coconuts?|fish)\b/i.test(e.description||''))));
  const spent=routine.reduce((sum,e)=>sum+Math.round(e.amount*100),0);
  const extra=Math.round(spent*left/day);
  // A scheduled EMI already includes any instalments paid against it.
  const emi=[...accruals,...totals.expenses.filter(e=>!e.scheduled && !e.opening)]
    .filter(e=>e.category==='loan_emi')
    .reduce((sum,e)=>sum+Math.round(e.amount*100),0);
  const expected=Math.round(totals.profit*100)-extra;
  return {left,spent:spent/100,extra:extra/100,expected:expected/100,
    emi:emi/100,afterEmi:(expected-emi)/100};
}
