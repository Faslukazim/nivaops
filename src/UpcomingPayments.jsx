import { FormHeading } from './components/FormHeading';
import { useEffect, useRef, useState } from 'react';
import { Card, fmt } from './components/ui';
import { supabase } from './lib/supabase';
import { EXPENSE_CATEGORIES } from './services/financeService';
import { billsForMonth, kolkataToday, unpaidTotal } from './utils/upcomingBills';

const field = 'min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 text-sm';
const button = 'min-h-11 rounded-xl px-3 text-sm font-semibold disabled:opacity-50';
const primary = button + ' bg-ink text-white';
const secondary = button + ' border border-border';
const categories = EXPENSE_CATEGORIES.filter(c => !['deposit_refund','opening_supplier'].includes(c.id));

function FormField({ label, children }) {
  return <label className="grid gap-1 text-xs font-semibold text-slate2">{label}{children}</label>;
}

export default function UpcomingPayments({ organizationId, buildings, propertyFilter, canManage }) {
  const today = kolkataToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState(null);
  const [refresh, reload] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);
  const request = useRef(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    if (!supabase || !organizationId) return;
    const [y, m] = month.split('-').map(Number);
    const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    Promise.all([supabase.from('upcoming_bills')
      .select('*,upcoming_bill_payments(due_on,paid_on,amount)')
      .eq('organization_id', organizationId)
      .lt('first_due', end)
      .lt('upcoming_bill_payments.due_on', end)
      ,supabase.rpc('supplier_estimates',{p_org:organizationId,p_month:month+'-01'})])
      .then(([{ data: result, error: failed },plans]) => {
        if (!active) return;
        if (failed) setError('Could not load payments. Try again.');
        else {
          setData({ month, organizationId, bills: result, plans: plans.data || [] });
          if(plans.error) setError('Supplier estimates unavailable. Refresh before adding a supplier bill.');
        }
      });
    return () => { active = false; };
  }, [organizationId, month, refresh]);

  function navigate(delta) {
    const [year, m] = month.split('-').map(Number);
    changeForm(null);
    setMonth(new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7));
  }

  function changeForm(next) {
    setError('');
    setForm(next);
    request.current = next?.type === 'new' ? crypto.randomUUID() : null;
  }

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    const values = new FormData(event.currentTarget);
    setBusy(true);
    inFlight.current = true;
    setError('');
    try {
      const index=date=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
      const lag=values.get('service') ? index(values.get('date'))-index(values.get('service')) : 0;
      if(lag<0||lag>36) throw Error('Choose a service month up to 36 months before or in the due month.');
      if(values.has('two') && (values.get('category')!=='electricity'||values.get('repeat')==='monthly'))
        throw Error('Two-month coverage is for one-time electricity bills only.');
      const [name, args] = form.plan ? ['record_supplier_bill',{
        p_id:request.current,p_org:organizationId,p_month:month+'-01',p_plan:form.plan.id,
        p_due:values.get('date'),p_amount:Number(values.get('amount'))
      }] : form.type === 'new' ? ['schedule_cost', {
        p_lag: lag, p_coverage: values.has('two') ? 2 : 1,
        p_id: request.current, p_org: organizationId, p_property: values.get('property') || null,
        p_shared: !values.get('property'), p_label: values.get('label'), p_category: values.get('category'),
        p_amount: Number(values.get('amount')), p_first_due: values.get('date'), p_monthly: values.get('repeat') === 'monthly',
      }] : form.type === 'pay' ? ['pay_cost', {
        p_remaining: form.bill.remaining,
        p_bill: form.bill.id, p_due: form.bill.due, p_paid: values.get('date'), p_amount: Number(values.get('amount')),
      }] : ['end_upcoming_bill', { p_bill: form.bill.id, p_before: values.get('date') }];
      const { error: failed } = await supabase.rpc(name, args);
      if (failed) throw failed;
      if (form.type === 'new') setMonth(String(values.get('date')).slice(0, 7));
      setData(null);
      changeForm(null);
      reload(n => n + 1);
    } catch (failed) {
      setError(failed.message || 'Could not save. Try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!supabase || !organizationId) return <Card className="p-4 text-sm">Connect your workspace to track upcoming payments.</Card>;
  const ready = data?.month === month && data?.organizationId === organizationId;
  const items = ready ? billsForMonth(data.bills, month, propertyFilter) : [];
  const arrears=ready ? data.bills.flatMap(b=>{
    const rows=[];
    let cursor=b.first_due.slice(0,7);
    while(cursor<month && (!b.end_before||cursor<=b.end_before.slice(0,7))){
      rows.push(...billsForMonth([b],cursor,propertyFilter).filter(row=>!row.payment));
      if(!b.monthly) break;
      const [year,m]=cursor.split('-').map(Number);
      cursor=new Date(Date.UTC(year,m,1)).toISOString().slice(0,7);
    }
    return rows;
  }) : [];
  const fiscalLabel = new Date(month + '-02T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  return <div className="grid gap-3">
    <Card className="today-deck grid gap-3 p-4 !rounded-[22px] !border-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-[22px] font-bold tracking-tight text-ink">Upcoming payments</h2>
        {canManage && <button type="button" disabled={busy} className={primary} onClick={() => changeForm({ type: 'new' })}>Add bill</button>}
      </div>
      <div className="flex items-center justify-between gap-3">
        <button type="button" className={secondary} disabled={busy} onClick={() => navigate(-1)} aria-label="Previous month">‹</button>
        <span className="text-sm font-semibold">{fiscalLabel}</span>
        <button type="button" className={secondary} disabled={busy} onClick={() => navigate(1)} aria-label="Next month">›</button>
      </div>
      {ready && <p className="text-sm text-slate2"><strong className="font-display text-[30px] font-semibold leading-tight tracking-tight tabular-nums break-words block text-ink">{fmt(unpaidTotal(items), 2)}</strong> due this month · {fmt(unpaidTotal(arrears),2)} unpaid from earlier months</p>}
    </Card>

    {ready && !propertyFilter && data.plans.length>0 && !form && <Card className="grid gap-3 p-4">
      <h3 className="font-semibold">Shared kitchen estimates</h3>
      <p className="text-sm text-slate2">Enter the full bill for {fiscalLabel} here once. Record payments separately against the bill.</p>
      {data.plans.map(plan=><div key={plan.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div className="text-sm">{plan.label}<p className="font-semibold">{fmt(plan.amount,2)} estimated</p></div>
        {canManage && <button type="button" className={secondary} onClick={()=>changeForm({ type:'new',plan })}>Enter bill</button>}
      </div>)}
    </Card>}
    {error && <div role="alert" className="rounded-xl bg-coral/10 p-3 text-sm text-coral">{error}
      {!form && <button className={button} onClick={() => { setError(''); reload(n => n + 1); }}>Retry</button>}
    </div>}
    {form && <Card className="overflow-hidden !rounded-[20px] !border-0">
      <form key={form.type + (form.bill?.id ?? '')} onSubmit={submit} className="entry-form grid gap-4 p-4 sm:p-5">
        <div className="-mx-4 -mt-4 sm:-mx-5 sm:-mt-5"><FormHeading kind="bill">{form.type === 'new' ? 'Add a bill' : form.type === 'pay' ? `Record payment: ${form.bill.label}` : `Stop scheduling: ${form.bill.label}`}</FormHeading></div>
        {form.plan && <div><strong>{form.plan.label} · {fiscalLabel}</strong>
          <p className="text-sm text-slate2">The full bill replaces the {fmt(form.plan.amount,2)} estimate for both properties. No payment will be recorded yet.</p>
        </div>}
        {form.type === 'new' && !form.plan && <>
          <FormField label="Bill name"><input className={field} name="label" required maxLength="120" placeholder="Building rent, breakfast or Wi-Fi" /></FormField>
          <FormField label="Expense category"><select name="category" className={field}>{categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></FormField>
          <FormField label="Applies to"><select name="property" className={field} defaultValue={propertyFilter ?? ''}>
            <option value="">Shared</option>{buildings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></FormField>
          <FormField label="Service month · leave blank for due month"><input className={field} type="month" name="service" /></FormField>
          <label className="text-sm"><input type="checkbox" name="two" /> Split electricity across two months ending in the service month</label>
          <p className="text-xs text-slate2">Enter the full supplier bill once. Record each payment against it. To change rates, stop repeats and add the new rate.</p>
          <FormField label="Repeat"><select className={field} name="repeat"><option value="once">One time</option><option value="monthly">Every month</option></select></FormField>
        </>}
        {form.type === 'pay' && <p className="text-xs text-slate2">This records cash paid without adding the bill to operating costs again. It does not send money. Don’t use this if the payment is already in Expenses.</p>}
        {form.type !== 'end' && <FormField label={form.plan ? 'Full monthly bill (₹)' : form.type === 'pay' ? 'Amount paid (₹)' : 'Expected amount (₹)'}>
          <input className={field} name="amount" type="number" required min="0.01" max={form.bill?.remaining??9999999999.99} step="0.01" defaultValue={form.bill?.remaining} />
        </FormField>}
        <FormField label={form.plan ? 'Payment due date' : form.type === 'new' ? 'First due date' : form.type === 'pay' ? 'Paid on' : 'Stop on or after this date'}>
          <input className={field} name="date" type="date" required min={form.plan ? month+'-01' : form.type === 'end' ? today : '2000-01-01'}
            max={form.type === 'pay' ? today : '2100-12-31'} defaultValue={form.type === 'new' && month !== today.slice(0, 7) ? month + '-01' : today} />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primary} disabled={busy}>{busy ? 'Saving…' : form.type === 'pay' ? 'Record payment' : 'Save'}</button>
          <button type="button" className={secondary} disabled={busy} onClick={() => changeForm(null)}>Cancel</button>
        </div>
      </form>
    </Card>}

    {!ready ? !error && <p role="status" className="p-3 text-sm text-slate2">Loading bills…</p> :
      !items.length && !arrears.length ? <Card className="p-4 text-sm text-slate2">No bills scheduled for this month in this view.</Card> :
      <Card className="divide-y divide-border">
        {[...arrears,...items].map(b => <div key={b.id+b.due} className="grid gap-2 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1"><p className="break-words font-semibold text-ink">{b.label}</p>
              <p className="text-xs text-slate2">{b.is_shared ? 'Shared' : buildings.find(p => p.id === b.property_id)?.name ?? 'Building'} · {b.monthly ? 'Monthly' : 'One time'}</p></div>
            <span className="font-semibold tabular-nums">{fmt(b.payment?.amount ?? b.remaining, 2)}</span>
          </div>
          <p className={`text-xs ${b.payment ? 'text-leaf' : b.due < today ? 'text-coral' : 'text-slate2'}`}>
            {b.paid>0 && !b.payment && `${fmt(b.paid,2)} paid · `}{b.payment ? `Paid ${b.payment.paid_on}` : b.due < today ? `Overdue since ${b.due}` : b.due === today ? 'Due today' : `Due ${b.due}`}
          </p>
          {canManage && <div className="flex flex-wrap gap-2">
            {!b.payment && <button type="button" className={secondary} disabled={busy} onClick={() => changeForm({ type: 'pay', bill: b })}>Record payment</button>}
            {(b.monthly || (!b.payment && b.due >= today)) && !b.end_before &&
              <button type="button" className={button + ' text-slate2'} disabled={busy} onClick={() => changeForm({ type: 'end', bill: b })}>{b.monthly ? 'Stop repeats' : 'Cancel bill'}</button>}
          </div>}
        </div>)}
      </Card>}
  </div>;
}
