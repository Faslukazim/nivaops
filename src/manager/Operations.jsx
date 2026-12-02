import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronRight, MessageCircle, ReceiptText } from 'lucide-react';
import { Btn, Card } from '../components/ui';
import { Loading, Notice, PageTitle, inputClass } from './ui';
import { addDays, money, todayInIndia } from './datesMoney';
import { CashScreen, FinanceAction, RecurringScreen, SuppliersScreen } from './Finance';
import { LeadAction, LeadsScreen } from './Leads';
import { RentAction, RentScreen } from './Rent';
import { ResidentAction, ResidentsScreen, RoomsScreen, UpcomingStays } from './Residents';
import ManagerSetup from './Setup';
import { loadManagerWork, managerCommand } from './service';

const MORE = [
  ['suppliers','Supplier bills'],['report','Cash and operating result'],
  ['recurring','Recurring obligations'],['settings','Settings'],
];
const RENT_ACTIONS = ['collect','correct','anchor','bill_history','rent_refund'];
const MONEY_ACTIONS = ['expense','transaction','supplier_bill','supplier_payment','posting','statement','recurring'];

function Today({ data, openRent, showAction, openLeads, openSuppliers, property }) {
  const urgent = data.bills.filter(bill => bill.outstanding_paise > 0 && bill.due_on <= addDays(data.today,2));
  const suppliers = data.payables.filter(bill => bill.outstanding_paise > 0 && (!bill.property_id || bill.property_id === property.id) && bill.due_on <= addDays(data.today,2));
  const enquiryCount = data.leads.filter(lead => (!lead.property_id || lead.property_id === property.id)
    && lead.follow_up_on && lead.follow_up_on <= data.today && ['new','contacted'].includes(lead.status)).length;
  return (
    <div className="space-y-4">
      <PageTitle title="Today" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="p-4">
          <h2 className="font-semibold">Rent collection</h2>
          <p className="mt-1 min-h-5 text-sm text-slate2">{urgent.length
            ? `${urgent.length} bills to review · ${money(urgent.reduce((sum,bill)=>sum+Number(bill.outstanding_paise),0))} due`
            : 'No rent due in the next two days.'}</p>
          <Btn variant="primary" className="mt-3 min-h-11 w-full justify-between" onClick={openRent}>
            Check rent <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Btn>
        </Card>
        <Card className="divide-y divide-border">
          <button type="button" onClick={() => showAction('expense')} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold hover:bg-mist">
            <ReceiptText className="h-4 w-4 text-slate2" aria-hidden="true" /> <span className="flex-1">Add expense</span><ChevronRight className="h-4 w-4 text-slate2" aria-hidden="true" />
          </button>
          <button type="button" onClick={openSuppliers} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold hover:bg-mist">
            <CalendarDays className="h-4 w-4 text-slate2" aria-hidden="true" /> <span className="flex-1">Supplier bills</span>
            {suppliers.length > 0 && <span className="text-xs font-normal text-slate2">{suppliers.length} due soon</span>}
            <ChevronRight className="h-4 w-4 text-slate2" aria-hidden="true" />
          </button>
          <button type="button" onClick={openLeads} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm font-semibold hover:bg-mist">
            <MessageCircle className="h-4 w-4 text-slate2" aria-hidden="true" /> <span className="flex-1">Enquiries</span>
            {enquiryCount > 0 && <span className="text-xs font-normal text-slate2">{enquiryCount} to follow up</span>}
            <ChevronRight className="h-4 w-4 text-slate2" aria-hidden="true" />
          </button>
        </Card>
      </div>
      <UpcomingStays data={data} showAction={showAction} />
    </div>
  );
}

function FinanceNav({ tab, setTab }) {
  const more = MORE.some(([value]) => value === tab);
  return (
    <nav aria-label="Finance" className="flex flex-wrap gap-1 rounded-2xl bg-border/50 p-1 sm:w-fit">
      {[['rent','Rent'],['expenses','Expenses']].map(([value,label]) => (
        <Btn key={value} aria-current={tab === value ? 'page' : undefined} variant={tab === value ? 'secondary' : 'ghost'}
          className="min-h-11 flex-1" onClick={() => setTab(value)}>{label}</Btn>
      ))}
      <select aria-label="More finance options" className={`${inputClass} w-auto max-w-full flex-1`} value={more ? tab : ''} onChange={event => { if (event.target.value) setTab(event.target.value); }}>
        <option value="">More</option>
        {MORE.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </nav>
  );
}

export default function ManagerOperations({ page, goToPage, organizationId, property, properties, settings, refreshSettings, canConfigure, settingsControls, refreshSignal }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [sheet, setSheet] = useState(null);
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState('rent');
  const [resident, setResident] = useState(null);
  const [enquiries, setEnquiries] = useState(false);
  const request = useRef(null);

  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let current = true;
    setError('');
    const today = todayInIndia();
    loadManagerWork(organizationId, property.id, addDays(today,2))
      .then(result => { if (current) setData(result); })
      .catch(err => { if (current) setError(err.message || 'Could not load manager operations.'); });
    return () => { current = false; };
  }, [organizationId,property.id,revision,refreshSignal]);

  function showAction(kind, item) {
    request.current = null;
    setSheet({ kind,item });
  }

  function showFinance(view, occupancyId = null) {
    setTab(view);
    setResident(occupancyId);
    setSheet(null);
    goToPage('finance');
  }

  async function save(action, payload) {
    const identity = JSON.stringify([action,payload]);
    if (request.current?.identity !== identity) request.current = { identity,key:crypto.randomUUID() };
    const result = await managerCommand(organizationId,action,payload,request.current.key);
    request.current = null;
    setSheet(null);
    setNotice(action === 'depart'
      ? result.notice_eligible ? 'Move-out confirmed. Notice qualifies for deposit return.' : 'Move-out confirmed. Review deposit terms separately.'
      : 'Saved.');
    reload();
  }

  if (!data && !error) return <Loading label="Loading manager operations" />;
  if (error) return <div className="space-y-3"><Notice error>{error}</Notice><Btn variant="secondary" onClick={reload}>Retry</Btn></div>;

  const rosterProps = { data,settings,property,showAction };
  const finance = { organizationId,property,properties,today:data.today,revision,showAction };
  const actions = { item:sheet?.item,kind:sheet?.kind,data,settings,property,properties,organizationId,
    today:data.today,propertyName:property.name,showAction,showRent:id => showFinance('rent',id),
    onClose:() => setSheet(null),save };
  const ACTION = sheet && (RENT_ACTIONS.includes(sheet.kind) ? RentAction
    : MONEY_ACTIONS.includes(sheet.kind) ? FinanceAction : sheet.kind.startsWith('lead') ? LeadAction : ResidentAction);

  return (
    <div className="space-y-3">
      {notice && <div className="flex items-center justify-between gap-2" role="status"><p className="text-sm text-green-hover">{notice}</p><Btn size="sm" onClick={() => setNotice('')}>Dismiss</Btn></div>}
      {page === 'dashboard' && (enquiries
        ? <LeadsScreen {...rosterProps} goBack={() => setEnquiries(false)} />
        : <Today {...rosterProps} openRent={() => showFinance('rent')} openLeads={() => setEnquiries(true)} openSuppliers={() => showFinance('suppliers')} />)}
      {page === 'rooms' && <RoomsScreen {...rosterProps} />}
      {page === 'tenants' && <ResidentsScreen {...rosterProps} />}
      {page === 'finance' && (
        <>
          <FinanceNav tab={tab} setTab={value => { setTab(value); setResident(null); }} />
          {tab === 'rent' && <RentScreen bills={data.bills} today={data.today} upiId={property.upi_id} occupancyId={resident} clearResident={() => setResident(null)} showAction={showAction} />}
          {['expenses','report'].includes(tab) && <CashScreen key={tab} {...finance} view={tab} />}
          {tab === 'suppliers' && <SuppliersScreen {...finance} payables={data.payables.filter(bill => !bill.property_id || bill.property_id === property.id)} />}
          {tab === 'recurring' && <RecurringScreen {...finance} reload={reload} />}
          {tab === 'settings' && <>
            {settingsControls}
            <ManagerSetup {...{ organizationId,property,settings,refreshSettings,canConfigure }} />
          </>}
        </>
      )}
      {ACTION && <ACTION key={sheet.kind + (sheet.item?.id ?? '')} {...actions} />}
    </div>
  );
}
