export const EXTENSION_DAY_RATES = { bedOnly: 350, withFood: 450 };

export function extensionQuote(rent, renewal, end, withoutFood, credit, dailyRate = null) {
  const days=(Date.parse(end)-Date.parse(renewal))/86400000;
  const gross=dailyRate === null ? Number(rent)*days/30 : dailyRate*days;
  const food=dailyRate === null && withoutFood ? 2000*days/30 : 0;
  const due=Math.round(dailyRate === null ? (Number(rent)-(withoutFood?2000:0))*days/30-credit : gross-credit);
  return {days,gross,food,due,valid:Number.isInteger(days)&&days>0&&days<=31&&due>=0};
}

export function latestRenewal(end, day) {
  if (!end || !day) return '';
  const d=new Date(end+'T00:00:00Z');
  const dateFor=offset=>{
    const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset+1,0));
    last.setUTCDate(Math.min(day,last.getUTCDate()));
    return last.toISOString().slice(0,10);
  };
  const current=dateFor(0);
  return current<end?current:dateFor(-1);
}