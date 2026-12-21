const sum = (rows,key) => rows.reduce((n,row)=>n+Math.round(Number(row[key]||0)*100),0)/100;

export function allocateExpense(expense, properties) {
  if (!expense.shared) return {[expense.propertyId]:expense.amount};
  const kitchen=['food','kitchen','opening_supplier'].includes(expense.category)
    || /\b(kitchen|cook|chef|cooking gas|lpg)\b/i.test(expense.description||'');
  const weight=kitchen?'meals':'beds';
  const total=properties.reduce((n,p)=>n+p[weight],0);
  if (!total) return {};
  const paise=Math.round(expense.amount*100);
  let assigned=0, cumulative=0;
  return Object.fromEntries(properties.map(p=>{
    cumulative+=p[weight];
    const target=Math.round(paise*cumulative/total);
    const share=target-assigned;
    assigned=target;
    return [p.id,share/100];
  }));
}

export function periodTotals(data,ids,all) {
  const props=data.properties||[];
  const selected=props.filter(p=>all||ids.includes(p.id));
  const cash=data.cash.filter(r=>all||ids.includes(r.property_id));
  const credit=kind=>sum(cash.filter(r=>r.kind===kind),'value');
  let unallocated=0;
  const allocate=rows=>rows.map(e=>{
    const shares=allocateExpense(e,props);
    if(!Object.keys(shares).length) unallocated+=e.amount;
    return {...e,amount:all?e.amount:ids.reduce((n,id)=>n+(shares[id]||0),0)};
  }).filter(e=>e.amount>0);
  const expenses=allocate(data.expenses);
  const cost=category=>sum(expenses.filter(e=>e.category===category),'amount');
  const opening=sum(expenses.filter(e=>e.opening||e.category==='opening_supplier'),'amount');
  const eligible=e=>!e.opening&&!['booking_refund','deposit_refund','loan_emi','asset_purchase','owner_withdrawal','opening_supplier'].includes(e.category);
  const cashCosts=sum(expenses.filter(eligible),'amount');
  const operating=[...expenses.filter(e=>!e.scheduled),...allocate(data.accruals||[])].filter(eligible);
  const field=key=>sum(selected,key);
  const earned=field('gross')-field('deductions')+field('adjustments')+credit('other')+field('forfeited')+field('cancellations');
  const running=sum(operating,'amount');
  return {opening,cashCosts,field,credit,cost,cash,expenses,operating,running,earned,unallocated,
    shared:sum(expenses.filter(e=>e.shared),'amount'),profit:earned-running,
    inflow:sum(cash,'value'),outflow:sum(expenses,'amount'),net:sum(cash,'value')-sum(expenses,'amount')};
}
