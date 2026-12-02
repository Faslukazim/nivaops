import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Btn, Card } from '../components/ui';
import { ActionRow, ActionSheet, AmountField, Field, Loading, ManagerStatus, Notice, PageTitle, ReceiptFields, RowList } from './ui';
import { displayDay, money, nextAnchor, paise } from './datesMoney';
import { getManagerPostings, getManagerReport, getRecurring, managerCommand } from './service';

const CATEGORY = [
  ['building_rent','Building rent'],['food','Food and supplies'],['salary','Salary'],
  ['maintenance','Maintenance'],['electricity','Electricity'],['internet','Internet'],['misc','Other'],
].map(([value,label]) => ({ value,label }));

const CASH_KINDS = [
  ['paid_expense','Paid expense'],['other_income','Other income'],['owner_draw','Owner withdrawal'],
  ['loan_principal','Loan principal'],['finance_cost','Financing cost'],['transfer','Account transfer'],
].map(([value,label]) => ({ value,label }));

function labelFor(code) {
  return [...CATEGORY,...CASH_KINDS].find(item => item.value === code)?.label ?? code.replaceAll('_',' ');
}

function scopeOptions(properties) {
  return [...properties.map(property => ({ value:property.id,label:property.name })), { value:'',label:'Shared across properties' }];
}

function MonthScope({ month, setMonth, scope, setScope, properties }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
      <Field label="Month" name="month" type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value); }} />
      <Field label="Scope" name="scope" value={scope} required={false} onChange={event => setScope(event.target.value)}
        options={[...properties.map(item => ({ value:item.id,label:item.name })),{ value:'',label:'Consolidated' }]} />
    </div>
  );
}

export function CashScreen({ view, organizationId, property, properties, today, revision, showAction }) {
  const [month, setMonth] = useState(today.slice(0,7));
  const [scope, setScope] = useState(property.id);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    const start = `${month}-01`;
    const work = view === 'report'
      ? getManagerReport(organizationId,scope,month)
      : getManagerPostings(organizationId,scope,start,nextAnchor(start,1));
    work.then(rows => { if (current) setData(rows); })
      .catch(err => { if (current) setError(err.message || 'Could not load finance.'); });
    return () => { current = false; };
  }, [organizationId,scope,month,revision,view]);

  const title = view === 'report' ? 'Cash and operating result' : 'Expenses';
  return (
    <div className="space-y-3">
      <PageTitle title={title} action={view !== 'report' && (
        <Btn variant="primary" className="min-h-11" onClick={() => showAction('expense')}><Plus className="h-4 w-4" /> Add expense</Btn>
      )} />
      <MonthScope {...{ month,setMonth,scope,setScope,properties }} />
      {error ? <Notice error>{error}</Notice> : !data ? <Loading /> : view === 'report' ? <Result data={data} /> : (
        <>
          <RowList label="Dated transactions" empty="No expenses recorded for this scope and month.">
            {data.filter(post => post.cash_paise < 0 || ['other_income','transfer'].includes(post.kind)).map(post => (
              <ActionRow key={post.id} title={labelFor(post.category || post.kind)}
                detail={`${displayDay(post.occurred_on)} · ${post.property_id ? properties.find(item => item.id === post.property_id)?.name ?? 'Property' : 'Shared'}`}
                status={<span className="text-sm font-semibold tabular-nums">{money(post.transfer_paise || post.cash_paise)}</span>}
                onClick={() => showAction('posting',post)} />
            ))}
          </RowList>
          <Btn variant="secondary" className="min-h-11 w-full" onClick={() => showAction('transaction')}>Other transaction</Btn>
        </>
      )}
    </div>
  );
}

function Result({ data }) {
  const income = Number(data.earned_rent_paise) + Number(data.other_income_paise);
  const expenses = Number(data.accrued_cost_paise) + Number(data.paid_operating_paise);
  const sections = [
    ['Cash', [['Received',data.cash_in_paise],['Paid out',data.cash_out_paise],['Net cash movement',data.cash_in_paise - data.cash_out_paise],['Transfers between accounts',data.transfers_paise]]],
    ['Operating result', [['Earned rent',data.earned_rent_paise],['Other income',data.other_income_paise],['Operating costs',expenses],['Operating result',income - expenses],['Financing cost',data.financing_cost_paise]]],
    ['Outstanding at month end', [['Deposits held',data.deposits_held_paise],['Booking advances held',data.advances_held_paise],['Supplier bills owed',data.suppliers_owed_paise]]],
  ];
  return sections.map(([title, entries]) => (
    <Card key={title} className="p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <dl className="mt-2 space-y-2">
        {entries.map(([label,amount]) => <div key={label} className="flex items-baseline justify-between gap-2 text-sm">
          <dt className="text-slate2">{label}</dt><dd className="font-semibold tabular-nums">{money(amount)}</dd>
        </div>)}
      </dl>
    </Card>
  ));
}

export function SuppliersScreen({ payables, properties, today, showAction }) {
  const [showSettled, setShowSettled] = useState(false);
  const visible = payables.filter(bill => showSettled || bill.outstanding_paise > 0);
  return (
    <div className="space-y-3">
      <PageTitle title="Supplier bills" action={<Btn variant="primary" className="min-h-11" onClick={() => showAction('supplier_bill')}>Add bill</Btn>} />
      <label className="flex min-h-11 items-center gap-2 text-sm text-slate2"><input type="checkbox" checked={showSettled} onChange={event => setShowSettled(event.target.checked)} />Include settled bills</label>
      <RowList label="Supplier bills" empty={showSettled ? 'No supplier bills.' : 'No outstanding supplier bills.'}>
        {visible.map(bill => (
          <ActionRow key={bill.id} title={`${bill.supplier} · ${money(bill.outstanding_paise > 0 ? bill.outstanding_paise : bill.amount_paise)}`}
            detail={`${bill.property_id ? properties.find(item => item.id === bill.property_id)?.name ?? 'Property' : 'Shared'} · ${bill.reference} · Due ${displayDay(bill.due_on)}${bill.statement_reference ? ` · ${bill.statement_reference}` : ''}`}
            status={bill.outstanding_paise === 0 ? <ManagerStatus label="Paid" /> : bill.due_on < today ? <ManagerStatus label="Overdue" /> : undefined}
            onClick={bill.outstanding_paise > 0 ? () => showAction('supplier_payment',bill) : undefined} />
        ))}
      </RowList>
      {payables.length > 0 && <Btn variant="secondary" className="min-h-11 w-full" onClick={() => showAction('statement')}>Link supplier statement</Btn>}
    </div>
  );
}

export function RecurringScreen({ organizationId, today, revision, showAction, reload }) {
  const [schedules, setSchedules] = useState(null);
  const [error, setError] = useState('');
  const [month, setMonth] = useState(today.slice(0,7));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    getRecurring(organizationId).then(rows => { if (active) setSchedules(rows); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [organizationId,revision]);

  async function prepare() {
    setBusy(true);
    setError('');
    try {
      const response = await managerCommand(organizationId,'generate_payables',{ month:`${month}-01` });
      setResult(response.created);
      reload();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <PageTitle title="Recurring obligations" action={<Btn variant="secondary" className="min-h-11" onClick={() => showAction('recurring')}>Add schedule</Btn>} />
      <Notice>Set up one schedule per agreed installment. For StayB, building rent is due in three installments by the 15th and salaries by the 10th.</Notice>
      {error && <Notice error>{error}</Notice>}
      {!schedules ? <Loading /> : <RowList label="Recurring schedules" empty="No recurring schedules.">
        {schedules.map(item => <ActionRow key={item.id} title={item.label}
          detail={`Day ${item.due_day} · ${money(item.amount_paise)}`}
          status={!item.active && <ManagerStatus label="Paused" />} onClick={() => showAction('recurring',item)} />)}
      </RowList>}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label="Month" type="month" name="month" value={month} onChange={event => setMonth(event.target.value)} />
        <Btn variant="primary" className="min-h-11" disabled={!month || busy} onClick={prepare}>Prepare bills</Btn>
      </div>
      {result != null && <Notice>{result === 0 ? 'Bills already prepared for that month.' : `${result} obligations prepared.`}</Notice>}
    </div>
  );
}

export function FinanceAction({ kind, item, data, property, properties, save, onClose }) {
  const [type, setType] = useState(kind === 'expense' ? 'paid_expense' : 'other_income');
  const [checked, setChecked] = useState([]);
  const [wholeStatement, setWholeStatement] = useState(false);
  const today = data.today;
  const scope = <Field label="Property or shared cost" name="property_id" defaultValue={property.id} options={scopeOptions(properties)} required={false} />;
  if (kind === 'posting') {
    return (
      <ActionSheet title={labelFor(item.kind)} subtitle={displayDay(item.occurred_on)} onClose={onClose}>
        <p className="text-lg font-semibold">{money(item.transfer_paise || item.cash_paise)}</p>
        {item.reference && <p className="text-sm text-slate2">Reference {item.reference}</p>}
        {item.note && <p className="text-sm text-slate2">{item.note}</p>}
      </ActionSheet>
    );
  }
  if (kind === 'statement') {
    return (
      <ActionSheet title="Link supplier statement" onClose={onClose}
        onSave={form => save('link_statement',{ ...form,bill_ids:checked })}>
        <Notice>Select the existing bills from one supplier. The statement links them without adding another cost.</Notice>
        <Field label="Statement reference" name="statement_reference" />
        {data.payables.map(invoice => <label key={invoice.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={checked.includes(invoice.id)}
            onChange={event => setChecked(ids => event.target.checked ? [...ids,invoice.id] : ids.filter(id => id !== invoice.id))} />
          {invoice.supplier} · {invoice.reference} · {money(invoice.amount_paise)}
        </label>)}
      </ActionSheet>
    );
  }
  if (kind === 'supplier_bill') {
    return (
      <ActionSheet title="Record supplier bill" onClose={onClose} onSave={form => save('supplier_bill',{ ...form,amount_paise:paise(form.amount) })}>
        {scope}
        <Field label="Supplier" name="supplier" />
        <Field label="Category" name="category" options={CATEGORY} defaultValue="food" />
        <Field label="Bill date" name="bill_on" type="date" defaultValue={today} max={today} />
        <Field label="Payment due" name="due_on" type="date" />
        <AmountField />
        <Field label="Bill reference" name="reference" />
        <Field label="Statement reference" name="statement_reference" required={false} />
      </ActionSheet>
    );
  }
  if (kind === 'supplier_payment') {
    const balance = wholeStatement ? data.payables.filter(bill => bill.supplier === item.supplier && bill.statement_reference === item.statement_reference)
      .reduce((total,bill) => total + Number(bill.outstanding_paise),0) : Number(item.outstanding_paise);
    return (
      <ActionSheet title="Record supplier payment" subtitle={`${item.supplier} · ${money(balance)} outstanding`} onClose={onClose}
        onSave={form => save('supplier_payment',{ ...form,payable_id:item.id,statement:wholeStatement,amount_paise:paise(form.amount) })}>
        {item.statement_reference && <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={wholeStatement} onChange={event => setWholeStatement(event.target.checked)} /> Apply to statement {item.statement_reference}
        </label>}
        {wholeStatement && <Notice>Payment settles the oldest bills on the statement first.</Notice>}
        <AmountField key={balance} defaultValue={balance / 100} max={balance / 100} />
        <ReceiptFields today={today} dateName="paid_on" label="Date paid" />
      </ActionSheet>
    );
  }
  if (kind === 'recurring') {
    return (
      <ActionSheet title={item ? 'Edit schedule' : 'Add recurring obligation'} onClose={onClose}
        onSave={form => save('recurring',{ ...form,schedule_id:item?.id ?? null,amount_paise:paise(form.amount),active:form.active === 'on' })}>
        {!item && scope}
        <Field label="Obligation name" name="name" defaultValue={item?.label ?? ''} />
        <Field label="Category" name="category" options={CATEGORY} defaultValue={item?.category ?? 'building_rent'} />
        <Field label="Monthly due day" name="due_day" type="number" min="1" max="31" defaultValue={item?.due_day ?? '10'} />
        <AmountField defaultValue={item ? Number(item.amount_paise) / 100 : ''} />
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={item?.active ?? true} /> Active</label>
      </ActionSheet>
    );
  }
  return (
    <ActionSheet title={kind === 'expense' ? 'Add paid expense' : 'Record other transaction'} onClose={onClose}
      onSave={form => save(type,{ ...form,amount_paise:paise(form.amount) })}>
      {kind !== 'expense' && <Field label="Type" name="type" options={CASH_KINDS} value={type} onChange={event => setType(event.target.value)} />}
      {scope}
      {type === 'paid_expense' && <Field label="Category" name="category" options={CATEGORY} defaultValue="misc" />}
      {type === 'other_income' && <Field label="Income category" name="category" />}
      {type === 'transfer' && <>
        <Field label="From account" name="from_account" />
        <Field label="To account" name="to_account" />
      </>}
      <AmountField />
      <ReceiptFields today={today} dateName="paid_on" label="Transaction date" />
      <Field label="Note" name="note" required={false} />
    </ActionSheet>
  );
}
