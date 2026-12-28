import {ExtensionDecision} from './components/ExtensionDecision';
import {ExtensionDepartureRevision} from './components/ExtensionDepartureRevision';
import {ExtensionReviewCard} from './components/ExtensionReviewCard';
import {collectionDisposition} from './utils/extensionProjection.mjs';
import { extensionMessageContext } from './utils/paymentMessage';
import { compareRentDueDates, noticeRenewal, rentRecordDueDate } from './utils/noticeRenewal';
import { priorRentReviewReason, isCurrentRentBill } from './utils/rentPolicy';
import FinanceControls, {useFinanceAccess} from './FinanceControls';
import { askReason, reverseEntry } from './services/financialControls';
import { ReceiptFields } from './components/ui';
import {pendingRefunds} from './services/financeService';
import { OPENING_MONTH } from './utils/rentPolicy';
import MenuAction from './components/MenuAction';
import { CalendarDays, ChartColumn, Copy, DoorOpen, Undo2, UserRound } from 'lucide-react';
import { FormHeading } from './components/FormHeading';
import { dateInIndia } from './utils/receiptDate';
// ─── Finance Page ─────────────────────────────────────────────────────────────
// Sub-tabs: Rent | Income | Expenses | P&L
// This is the primary decision-making module for hostel operators.

import { useState, useEffect, useMemo, useRef } from 'react';
import ActionSheet from './components/ActionSheet';
import FinanceOverview from './FinanceOverview';
import MoneyMovement from './components/MoneyMovement';
import UpcomingPayments from './UpcomingPayments';
import MonthlyReview from './components/MonthlyReview';
import ExpenseBreakdown from './components/ExpenseBreakdown';
import { useToast } from './lib/toast.jsx';
import { supabase } from './lib/supabase';
import {
  ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal, Plus, Trash2,
  Loader2, CreditCard, TrendingUp, TrendingDown, Camera, Pencil,
} from 'lucide-react';
import {
  fmt, Label, Card, SectionHeader, Btn, IconBtn,
  StatusBadge, WhatsAppLink, EmptyState, CollectModal, MoneyInput, normalizePhone,
} from './components/ui';
import {
  ensurePaymentRecords, fetchPaymentRecords, fetchPriorRentBalances,
  markRecordPaid, markRecordUnpaid, correctUnpaidRecordDue,
} from './services/paymentService';
import {
  STATUS, computeRecordStatus, computeTenantStatus, recordDaysOverdue, recordDaysUntilDue,
} from './utils/paymentStatus';
import {
  EXPENSE_CATEGORIES,
  fetchExpenses, fetchCommonExpenses, addExpense, updateExpense,
} from './services/financeService';
import {
  INCOME_CATEGORIES, RENT_CYCLE_ADJUSTMENT_CATEGORY, fetchIncomeRecords, addIncomeRecord,
} from './services/incomeService';
import { periodTotals } from './utils/periodTotals';

// ─── Shared helpers ───────────────────────────────────────────────────────────

function ymNow() { return dateInIndia().slice(0, 7); }
function ymPrev(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 2);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function ymNext(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function ymLabel(ym) {
  return new Date(ym + '-02').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
}

function MonthNav({ ym, onChange, disabled = false }) {
  const cur = ymNow();
  return (
    <div className="flex items-center justify-between px-3 py-2 bg-white rounded-[18px] shadow-card">
      <IconBtn aria-label="Previous month" disabled={disabled || ym <= OPENING_MONTH} onClick={() => onChange(ymPrev(ym))} className="rounded-full hover:bg-black/[0.04]"><ChevronLeft className="h-4 w-4 text-ink" /></IconBtn>
      <span className="font-display text-lg font-semibold text-ink tabular-nums tracking-tight">{ymLabel(ym)}</span>
      <IconBtn
        onClick={() => onChange(ymNext(ym))}
        aria-label="Next month"
        disabled={disabled || ym >= cur}
        className="rounded-full hover:bg-black/[0.04] disabled:opacity-30 disabled:pointer-events-none"
      >
        <ChevronRight className="h-4 w-4 text-ink" />
      </IconBtn>
    </div>
  );
}

// ─── Sub-nav ──────────────────────────────────────────────────────────────────

const SUB_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'rent', label: 'Collections' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'cash', label: 'Cash flow' },
  { id: 'pl', label: 'P&L' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'income', label: 'Income' },
  { id: 'health', label: 'Financial Health' },
  { id: 'history', label: 'Audit history' },
  { id: 'access', label: 'Staff permissions' },
];

function SubNav({ active, onChange, tabs }) {
  const moreMenu = useRef(null);
  const report = tabs.slice(4).find(tab => tab.id === active);
  useEffect(() => {
    function dismiss(event) {
      const menu = moreMenu.current;
      if (menu?.open && !menu.contains(event.target)) menu.open = false;
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);

  function select(tab) {
    if (moreMenu.current) moreMenu.current.open = false;
    onChange(tab);
  }

  return (
    <nav aria-label="Finance" className="flex min-w-0 items-stretch gap-0.5 rounded-[14px] bg-ink/[0.05] p-0.5 [&>details>summary]:justify-center sm:[&>details]:flex-1">
      {tabs.slice(0, 4).map(tab => (
        <button key={tab.id} type="button" aria-current={active === tab.id ? 'page' : undefined}
          onClick={() => select(tab.id)}
          className={`min-h-11 min-w-0 flex-auto rounded-xl px-0.5 sm:px-3 text-[11px] sm:text-sm font-semibold ${active === tab.id ? 'bg-white text-ink shadow-card' : 'text-slate2 hover:text-ink'}`}>
          {tab.label}
        </button>
      ))}
      <details hidden={tabs.length<=4} ref={moreMenu} className="relative" onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary').focus();
        }
      }}>
        <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-semibold [&::-webkit-details-marker]:hidden ${report ? 'bg-white text-ink shadow-card' : 'text-slate2 hover:text-ink'}`}>
          {report?.label ?? 'More'}
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </summary>
        <div className="absolute right-0 top-full z-20 mt-2 w-52 rounded-[18px] border border-border bg-white p-2 shadow-lift">
          {tabs.slice(4).map(tab => (
            <MenuAction key={tab.id} icon={tab.id === 'income' ? TrendingUp : ChartColumn}
              aria-current={active === tab.id ? 'page' : undefined} onClick={() => select(tab.id)}>
              {tab.label}
            </MenuAction>
          ))}
        </div>
      </details>
    </nav>
  );
}

// ─── Rent Tab ─────────────────────────────────────────────────────────────────

const STATUS_META = {
  vacating: { label: 'Vacating / checkout pending', bg: 'bg-amber/5', border: 'border-amber/20', text: 'text-amber', dot: 'bg-amber' },
  [STATUS.OVERDUE]:  { label: 'Overdue',  bg: 'bg-coral/8',  border: 'border-coral/20',  text: 'text-coral',  dot: 'bg-coral'  },
  [STATUS.DUE_TODAY]:{ label: 'Due Today',bg: 'bg-amber/8',  border: 'border-amber/20',  text: 'text-amber',  dot: 'bg-amber'  },
  [STATUS.DUE_SOON]: { label: 'Due Soon', bg: 'bg-amber/5',  border: 'border-amber/15',  text: 'text-amber',  dot: 'bg-amber/70'},
  [STATUS.PAID]:     { label: 'Paid',     bg: 'bg-leaf/5',   border: 'border-leaf/20',   text: 'text-leaf',   dot: 'bg-leaf'   },
  [STATUS.UPCOMING]: { label: 'Upcoming', bg: 'bg-mist', border: 'border-border', text: 'text-slate2', dot: 'bg-slate2/40' },
};

export function RentStatusRow({ organizationId, r, ym, onMarkPaid, onMarkUnpaid, onViewTenant, upiId, onScheduleVacate, onConfirmVacate, onCancelVacateNotice }) {
  const [confirmUndo, setConfirmUndo] = useState(false);
  const trigger = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  function closeMenu() { setMenuOpen(false); requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true })); }
  function selectAction(action) { closeMenu(); action(); }
  const st = computeRecordStatus(r, ym);
  const toast = useToast();
  const phone = normalizePhone(r.phone) || String(r.phone ?? '').trim();
  const tenant = r.activeTenant;
  const dueDate = rentRecordDueDate(ym, r.dueDay);
  const notice = tenant?.noticeEndDate;
  const noticeBill = noticeRenewal(r, tenant, ym);
  const isExtension = noticeBill?.kind === 'extension';
  const reviewExtension = noticeBill?.kind === 'review';
  const extensionOnly = isExtension || reviewExtension;
  const renewalOnNotice = noticeBill?.kind === 'hold';
  const canSchedule = Boolean(tenant && ym === ymNow());
  const today = dateInIndia();

  async function copyPhone() {
    try {
      await navigator.clipboard.writeText(phone);
      toast.success('Phone number copied');
    } catch {
      toast.error('Could not copy. Open the tenant profile to view the number.');
    }
  }

  const daysOd = recordDaysOverdue(r, ym);
  const daysUntil = recordDaysUntilDue(r);

  let statusLine = null;
  if (st === STATUS.OVERDUE) {
    statusLine = <p className="text-xs font-semibold text-coral">{daysOd === 1 ? '1 day overdue' : `${daysOd} days overdue`}</p>;
  } else if (st === STATUS.DUE_TODAY) {
    statusLine = <p className="text-xs font-semibold text-amber">Due today</p>;
  } else if (st === STATUS.DUE_SOON) {
    statusLine = <p className="text-xs text-amber">Due in {daysUntil} day{daysUntil !== 1 ? 's' : ''}</p>;
  } else if (st === STATUS.PAID && r.paidAt) {
    statusLine = (
      <p className="text-xs text-slate2">
        {r.amountCollected != null && r.amountCollected !== r.amount
          ? <>Paid {dateInIndia(new Date(r.paidAt))} · {fmt(r.amountCollected + (r.partialTotal || 0))} collected · <span className="text-coral">{fmt(r.amount - r.amountCollected)} deducted</span>{r.deductionReason ? ` · ${r.deductionReason}` : ''}</>
          : `Paid ${dateInIndia(new Date(r.paidAt))}`}
      </p>
    );
  } else if (st === STATUS.UPCOMING) {
    statusLine = <p className="text-xs text-slate2">Due on day {r.dueDay ?? 1}</p>;
  }


  if (r.extensionProjection) return <ExtensionReviewCard record={r} onView={()=>onViewTenant?.(r.tenantId)}/>;
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onViewTenant?.(r.tenantId)}
            className="break-words text-left text-sm font-semibold text-ink hover:underline">{r.name}</button>
          <p className="mt-0.5 text-xs text-slate2">{r.propertyName && `${r.propertyName} · `}Room {r.roomNumber} · Bed {r.bedNumber}</p>
          {r.billMonth && r.billMonth < ymNow() && <p className="mt-0.5 text-xs font-medium text-slate2">Original bill · {ymLabel(r.billMonth)}</p>}
        </div>
        <span className="shrink-0 text-base font-semibold tabular-nums text-ink">
          {isExtension ? fmt(noticeBill.quote.due) : reviewExtension ? 'Review' : fmt(r.status === 'paid' ? r.amount + (r.partialTotal || 0) : r.amount)}
        </span>
      </div>
      <div className="mt-1 space-y-1">
        {r.partialTotal > 0 && <p className="text-xs font-semibold text-leaf">Earlier payments {fmt(r.partialTotal)} · Original bill {fmt(r.partialTotal + r.amount)}</p>}
        {r.status === 'paid' && r.method && <p className="text-xs text-slate2">{r.method} {r.reference}</p>}
        {!extensionOnly && !r.partialTotal && ym === ymNow() && tenant?.monthlyRent != null && Number(tenant.monthlyRent) !== Number(r.amount) && (
          <p className="text-xs font-medium text-due-ink">
            Monthly rent {fmt(tenant.monthlyRent)} · Billed {fmt(r.amount)}
          </p>
        )}
        {r.bookingAdvance > 0 && r.isMoveInMonth && <p className="text-xs text-slate2">Booking advance credited: <span className="font-semibold text-leaf">{fmt(r.bookingAdvance)}</span></p>}
        {isExtension ? <p className="text-xs font-semibold text-ink">Extension · {noticeBill.quote.days} {noticeBill.quote.days === 1 ? 'night' : 'nights'} · Collect by {dueDate}{noticeBill.quote.credit>0 ? ' · Deposit quote −'+fmt(noticeBill.quote.credit) : ''}</p>
          : reviewExtension ? <p className="text-xs font-semibold text-amber">Extension needs review. Check existing payments and dates before collecting.</p>
          : renewalOnNotice ? <p className="text-xs font-semibold text-amber">Renewal on hold · Confirm checkout or cancel notice</p> : statusLine}
        {notice && <p className="text-xs font-semibold text-amber">Vacating {new Date(notice + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}{notice <= today ? ' · Checkout pending' : ''}</p>}
      </div>
      <div className="mt-3 flex items-center gap-2">
        {extensionOnly ? (
          <>
          {isExtension && <WhatsAppLink organizationId={organizationId} name={r.name} phone={r.phone} roomNumber={r.roomNumber} bedNumber={r.bedNumber}
            rent={noticeBill.quote.due} extension={extensionMessageContext(noticeBill,tenant)} upiId={upiId} className="min-h-11 min-w-11 shrink-0" />}
          <Btn size="sm" variant="secondary" className="min-h-11 min-w-0 flex-1"
            onClick={() => {
              if (reviewExtension) onViewTenant?.(r.tenantId);
              else if (notice <= today) onConfirmVacate?.(tenant);
              else onScheduleVacate?.(tenant, notice);
            }}>
            {reviewExtension ? 'View tenant' : notice <= today ? 'Review checkout' : 'Edit notice'}
          </Btn></>
        ) : st !== STATUS.PAID ? (
          <>
            {r.phone && !renewalOnNotice && <WhatsAppLink organizationId={organizationId} name={r.name} phone={r.phone} roomNumber={r.roomNumber} bedNumber={r.bedNumber}
              rent={r.amount} partialTotal={r.partialTotal} label="WhatsApp" upiId={upiId} advance={r.isMoveInMonth ? r.bookingAdvance : 0}
              billMonth={ymLabel(ym)} className="min-h-11 min-w-0 flex-1 !px-2" />}
            <Btn size="sm" variant={renewalOnNotice ? 'secondary' : 'primary'} className="min-h-11 min-w-0 flex-1 justify-center text-center leading-tight !px-2" onClick={() => onMarkPaid(r)}>Record payment</Btn>
          </>
        ) : <div className="flex-1"><StatusBadge status="paid" /></div>}
        <button ref={trigger} type="button" aria-label={`More actions for ${r.name}`} aria-haspopup="dialog" aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-slate2 hover:bg-mist">
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
        <ActionSheet title={r.name} subtitle="Rent actions" open={menuOpen} onClose={closeMenu}>
          <MenuAction icon={UserRound} onClick={() => selectAction(() => onViewTenant?.(r.tenantId))}>View tenant</MenuAction>
          {phone && <MenuAction icon={Copy} onClick={() => selectAction(copyPhone)}>Copy number</MenuAction>}
          {canSchedule && <MenuAction icon={CalendarDays} onClick={() => selectAction(() => onScheduleVacate?.(tenant, notice || dueDate))}>
            {notice ? 'Edit notice' : 'Schedule vacate'}
          </MenuAction>}
          {(tenant || st === STATUS.PAID) && <div className="mt-2 border-t border-border pt-2">
            {st === STATUS.PAID && <MenuAction icon={Undo2} danger onClick={() => selectAction(() => setConfirmUndo(true))}>Reverse payment</MenuAction>}
            {tenant && <MenuAction icon={DoorOpen} danger onClick={() => selectAction(() => onConfirmVacate?.(tenant))}>Vacate</MenuAction>}
          </div>}
        </ActionSheet>
      </div>
      {confirmUndo && <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-mist px-3 py-2 text-xs">
        <span className="flex-1 text-slate2">Reverse payment?</span>
        <Btn size="sm" variant="danger" onClick={() => { onMarkUnpaid(r); setConfirmUndo(false); }}>Yes, undo</Btn>
        <Btn size="sm" variant="ghost" onClick={() => setConfirmUndo(false)}>Cancel</Btn>
      </div>}
    </div>
  );
}

function RentSection({ organizationId, title, meta, records, ym, onMarkPaid, onMarkUnpaid, onViewTenant, onScheduleVacate, onConfirmVacate, onCancelVacateNotice }) {
  if (records.length === 0) return null;
  return (
    <div className={`rounded-xl border ${meta.border}`}>
      <div className={`flex items-center justify-between rounded-t-xl px-4 py-2.5 ${meta.bg}`}>
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
          <span className={`text-xs font-bold uppercase tracking-wide ${meta.text}`}>{title}</span>
        </div>
        <span className={`text-xs font-semibold ${meta.text}`}>{records.length}</span>
      </div>
      <div className="divide-y divide-border rounded-b-xl bg-white">
        {records.map(r => (
          <RentStatusRow organizationId={organizationId} key={r.id} r={r} ym={r.billMonth || ym} onMarkPaid={onMarkPaid} onMarkUnpaid={onMarkUnpaid} onViewTenant={onViewTenant} upiId={r.upiId} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} />
        ))}
      </div>
    </div>
  );
}

function RentTab({ owner, organizationId, rentProperties, tenants, rentRevision, onViewTenant, onPaymentChange, onExtensionChange, checkRequest, onScheduleVacate, onConfirmVacate, onCancelVacateNotice }) {
  const toast = useToast();
  const [ym, setYm] = useState(ymNow);
  const [extensionRevision,refreshExtension]=useState(0);
  const [records, setRecords] = useState([]);
  const [loadedKey, setLoadedKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [collecting, setCollecting] = useState(null);
  const [tab, setTab] = useState('unpaid');
  const [query, setQuery] = useState('');
  const [tenantFilter, setTenantFilter] = useState(null);
  const [generationReview, setGenerationReview] = useState(0);
  const earlier = tab === 'earlier';
  const requestKey=[earlier?'earlier':'month',ym,rentRevision,rentProperties.map(p=>p.id).join(',')].join('|');
  const recordsReady=loadedKey===requestKey;
  const loadingRows=loading||(!error&&!recordsReady);
  const lastCurrentMonth = useRef(ymNow());
  useEffect(() => {
    const refresh = () => {
      const next = ymNow(), prior = lastCurrentMonth.current;
      if (next === prior) return;
      lastCurrentMonth.current = next;
      setYm(value => value === prior ? next : value);
    };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => {window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  }, []);

  useEffect(() => {
    if (!checkRequest) return;
    const tenant = checkRequest.tenant;
    setTab(checkRequest.action === 'earlier' ? 'earlier' : tenant && computeTenantStatus(tenant) === STATUS.PAID ? 'paid' : 'unpaid');
    setYm(ymNow());
    setQuery(tenant?.name ?? '');
    setTenantFilter(tenant?.id ?? null);
  }, [checkRequest]);

  useEffect(() => {
    if (!rentProperties.length) { setRecords([]); setLoadedKey(requestKey); setLoading(false); return; }
    let current = true;
    setLoading(true);
    setError('');
    setRecords([]);
    setGenerationReview(0);
    Promise.all(rentProperties.map(async property => {
      const generation = earlier ? null : await ensurePaymentRecords(property.id, ym);
      const rows = earlier ? await fetchPriorRentBalances(property.id, ymNow()) : await fetchPaymentRecords(property.id, ym);
      return {rows:rows.map(row => ({ ...row, propertyId: property.id, propertyName: property.name, upiId: property.upi_id })),review:generation?.needs_review??0};
    })).then(groups => { if (current) {setRecords(groups.flatMap(g=>g.rows));setLoadedKey(requestKey);setGenerationReview(groups.reduce((n,g)=>n+g.review,0));} })
      .catch(err => { if (current) setError(err.message || 'Could not load rent.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [rentProperties, ym, rentRevision, earlier, extensionRevision]);

  const sections = earlier ? [STATUS.OVERDUE] : tab === 'paid'
    ? [STATUS.PAID]
    : [STATUS.OVERDUE, STATUS.DUE_TODAY, STATUS.DUE_SOON, 'vacating', STATUS.UPCOMING];
  const tenantById = new Map((tenants ?? []).map(tenant => [tenant.id, tenant]));
  const grouped = Object.fromEntries(sections.map(status => [status, []]));
  const filter = query.trim().toLowerCase();
  const settlementReview = [];
  const linkedExtensions = [];
  const byAge = (a,b) => rentRecordDueDate(a.billMonth || ym,a.dueDay).localeCompare(rentRecordDueDate(b.billMonth || ym,b.dueDay)) || String(a.id).localeCompare(String(b.id));
  for (const record of recordsReady?records:[]) {
    const activeTenant = tenantById.get(record.tenantId);
    const billMonth = record.billMonth || ym;
    const notice = noticeRenewal(record, activeTenant, billMonth);
    const status = earlier ? STATUS.OVERDUE : notice ? 'vacating' : computeRecordStatus(record, billMonth);
    const matches = tenantFilter ? record.tenantId === tenantFilter
      : `${record.name} ${record.phone} ${record.propertyName ?? ''} ${record.roomNumber}`.toLowerCase().includes(filter);
    if (!matches) continue;
    if (record.extensionProjection) {
      const d=collectionDisposition(record);
      if ((tab==='paid' && d.kind==='settled') || (tab!=='paid' && d.kind!=='settled')) linkedExtensions.push({...record,activeTenant});
      continue;
    }
    if (!grouped[status]) continue;
    if (earlier && record.status === 'paid') continue;
    const reviewReason=earlier?priorRentReviewReason(record,activeTenant,notice):null;
    if (reviewReason) settlementReview.push({...record,reviewReason});
    else grouped[status].push({ ...record, activeTenant });
  }
  for (const status of [STATUS.OVERDUE, STATUS.DUE_TODAY, STATUS.DUE_SOON, STATUS.UPCOMING]) {
    grouped[status]?.sort(earlier ? byAge : (a, b) => compareRentDueDates(a, b, ym));
  }
  settlementReview.sort(byAge);
  const matchCount = sections.reduce((sum, status) => sum + grouped[status].length, 0) + settlementReview.length + linkedExtensions.length;

  async function confirmPaid(amountCollected, deductionReason, receiptDate, receipt) {
    const record = collecting;
    if(record.extensionProjection || record.ordinaryActionAllowed===false) throw new Error('Extension needs a dedicated settlement action.');
    const { paidAt, amount, partialTotal } = await markRecordPaid(record.id, record.amount, amountCollected, deductionReason, receiptDate, receipt);
    if (receipt.partial) {
      setRecords(rows => rows.map(row => row.id === record.id ? {...row, amount, partialTotal} : row));
      setCollecting(null);
      toast.success('Partial payment saved. ' + fmt(amount) + ' still due.');
      return;
    }
    setRecords(rows => rows.map(row => row.id === record.id
      ? { ...row, status: 'paid', paidAt, amountCollected, deductionReason, method:receipt.method, reference:receipt.reference }
      : row));
    setCollecting(null);
    toast.success('Rent payment recorded');
    if (isCurrentRentBill(record,ym,ymNow())) onPaymentChange?.(record.propertyId, record.tenantId, {paymentStatus:'Paid',paymentDate:dateInIndia(new Date(paidAt)),paidBillMonth:record.billMonth||ym});
  }

  async function handleUnpaid(record) {
    try {
      await markRecordUnpaid(record);
      setRecords(rows => rows.map(row => row.id === record.id
        ? { ...row, status: 'unpaid', paidAt: null, amountCollected: null, deductionReason: null }
        : row));
      if(isCurrentRentBill(record,ym,ymNow()))onPaymentChange?.(record.propertyId,record.tenantId,{paymentStatus:'Unpaid',paymentDate:'',paidBillMonth:null});
      toast.success('Payment undone');
    } catch (err) {
      toast.error(err.message || 'Could not undo payment.');
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <section aria-label="Rent records" className="today-deck space-y-3 rounded-[22px] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!loadingRows && !error && (
            <p className="flex flex-wrap items-baseline gap-x-2 font-medium text-slate2">
              <span className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">{matchCount}</span>
              {earlier?'earlier rent':`${tab} rent`} {matchCount === 1 ? 'record' : 'records'}
            </p>
          )}
          {earlier?<p className="text-xs text-slate2">All earlier billing months</p>:<MonthNav ym={ym} onChange={setYm} />}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div role="group" aria-label="Payment status" className="grid grid-cols-3 rounded-[14px] bg-ink/[0.05] p-0.5 flex-1">
            {[['unpaid', 'Unpaid'], ['paid', 'Paid'], ['earlier','Earlier dues']].map(([id, label]) => (
              <button type="button" key={id} aria-pressed={tab === id}
                className="min-h-11 rounded-xl px-4 text-[13px] font-semibold text-slate2 transition-colors hover:text-ink focus-visible:outline-tint aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-card" onClick={() => {if(id==='earlier')setYm(ymNow());setTab(id);}}>{label}</button>
            ))}
          </div>
          <input type="search" aria-label="Search rent by name, phone, or room" placeholder="Search rent"
            value={query} onChange={event => { setQuery(event.target.value); setTenantFilter(null); }}
            className="min-h-11 min-w-0 rounded-[14px] border border-border bg-white px-3 text-sm text-ink focus:ring-2 focus:ring-green/30 sm:w-2/5" />
        </div>
      </section>
      {!loadingRows&&!error&&generationReview>0&&<p role="alert" className="rounded-xl border border-coral/30 bg-coral/5 p-3 text-sm text-coral">{generationReview} monthly bills need owner review. No receipt or charge was created for those stays.</p>}
      {error ? (
        <div role="alert" className="rounded-xl border border-coral/30 bg-coral/5 p-4 text-sm text-coral">{error}</div>
      ) : loadingRows ? (
        <div role="status" className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-slate2" aria-label="Loading rent" />
        </div>
      ) : matchCount > 0 ? (
        <>{linkedExtensions.length>0&&<Card className="overflow-hidden"><SectionHeader title="Extension payments"/><div className="divide-y divide-border">{linkedExtensions.map(r=><div key={r.id} className="extension-review min-w-0 px-4 py-3 text-sm text-ink">
          <ExtensionReviewCard compact record={r} onView={()=>onViewTenant?.(r.tenantId)}/>
          {owner&&import.meta.env.VITE_STAYB_EARLY_RECEIPTS==='true'&&r.extensionProjection&&!r.extensionProjection.holdReason&&
            <><ExtensionDecision key={r.extensionProjection.revision} projection={r.extensionProjection} onSaved={()=>{refreshExtension(v=>v+1);onExtensionChange?.();}}/><ExtensionDepartureRevision key={r.extensionProjection.revision+"-departure"} projection={r.extensionProjection} onSaved={()=>{refreshExtension(v=>v+1);onExtensionChange?.();}}/></>}
        </div>)}</div></Card>}{sections.map(status => (
          <RentSection organizationId={organizationId} key={status} title={STATUS_META[status].label} meta={STATUS_META[status]}
            records={grouped[status]} ym={ym}
            onMarkPaid={setCollecting} onMarkUnpaid={handleUnpaid} onViewTenant={onViewTenant} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} />
        ))}{settlementReview.length>0&&<Card className="overflow-hidden"><SectionHeader title="Checkout / settlement review"/><p className="px-4 pb-2 text-xs text-slate2">Verify these older balances against the previous stay before recording payment.</p><div className="divide-y divide-border">{settlementReview.map(r=><div key={r.id} className="flex items-start justify-between gap-3 px-4 py-3"><div className="min-w-0"><p className="break-words font-semibold text-sm">{r.name}</p><p className="text-xs text-slate2">{r.propertyName} · {ymLabel(r.billMonth)} · {recordDaysOverdue(r,r.billMonth)} days late</p><p className="text-xs text-due-ink">{r.reviewReason}</p></div><span className="shrink-0 font-semibold tabular-nums">{fmt(r.amount)}</span></div>)}</div></Card>}</>
      ) : (
        <Card>
          <EmptyState icon={CreditCard}
            title={filter ? 'No matching rent records' : earlier ? 'No earlier rent balances' : tab === 'paid' ? 'No payments recorded' : 'No unpaid rent records'} />
        </Card>
      )}
      {collecting && (
        <CollectModal
          record={{ ...collecting, bookingAdvance: collecting.isMoveInMonth ? collecting.bookingAdvance : 0 }}
          context={[collecting.propertyName, ymLabel(collecting.billMonth || ym)].filter(Boolean).join(' · ')}
          onCorrectDue={async value => {
            const amount = await correctUnpaidRecordDue(collecting, value);
            setRecords(rows => rows.map(row => row.id === collecting.id ? { ...row, amount } : row));
            setCollecting({ ...collecting, amount });
            return amount;
          }}
          chooseReceiptDate
          onConfirm={confirmPaid}
          onCancel={() => setCollecting(null)}
        />
      )}
    </div>
  );
}

// ─── Expenses Tab ─────────────────────────────────────────────────────────────

function expenseBusinessDate() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
}

function newExpense() {
  return {
    category: '',
    amount: '',
    description: '',
    expenseDate: expenseBusinessDate(),
  };
}

function budgetKey(propertyId) { return `expense-budgets-${propertyId}`; }
function loadBudgets(propertyId) {
  try { return JSON.parse(localStorage.getItem(budgetKey(propertyId)) ?? '{}'); } catch { return {}; }
}
function saveBudgets(propertyId, budgets) {
  localStorage.setItem(budgetKey(propertyId), JSON.stringify(budgets));
}

function ExpensesTab({ financeIds, properties, organizationId, selectedPropertyId, propertyName, addRequest, canDelete = true, includeShared = true }) {
  const toast = useToast();
  const [ym, setYm] = useState(ymNow);
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => ({ ...newExpense(), allocation: selectedPropertyId }));
  const [editingExpense, setEditingExpense] = useState(null);
  const [reload, setReload] = useState(0);
  const allocationProperties = properties.filter(p => p.organization_id === organizationId && !p.is_demo);
  const eligibleProperties = allocationProperties.length ? allocationProperties : properties.filter(p => financeIds.includes(p.id));
  const [showForm, setShowForm] = useState(Boolean(addRequest));
  const [pending,setPending]=useState([]);
  const isRefund=form.category==='deposit_refund' && !editingExpense;
  const refundReceipt=form.receipt || {method:'UPI',reference:''};
  useEffect(()=>{
    let active=true;
    setPending([]);
    if(showForm && isRefund && form.allocation && form.allocation!=='common')
      pendingRefunds(form.allocation).then(rows=>{if(active)setPending(rows);})
        .catch(e=>{if(active)toast.error(e.message);});
    return ()=>{active=false;};
  },[form.allocation,isRefund,showForm]);
  const postingExpense = useRef(false);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [budgets, setBudgets] = useState(() => loadBudgets(selectedPropertyId));
  const [editingBudget, setEditingBudget] = useState(null);
  const [budgetDraft, setBudgetDraft] = useState('');

  useEffect(() => {
    setBudgets(loadBudgets(selectedPropertyId));
  }, [selectedPropertyId]);

  function handleSetBudget(catId) {
    const val = Number(budgetDraft);
    const updated = { ...budgets, [catId]: val > 0 ? val : undefined };
    if (val <= 0) delete updated[catId];
    saveBudgets(selectedPropertyId, updated);
    setBudgets(updated);
    setEditingBudget(null);
    setBudgetDraft('');
  }

  useEffect(() => {
    if (addRequest) setShowForm(true);
  }, [addRequest]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    setExpenses([]);
    Promise.all([...financeIds.map(id => fetchExpenses(id, ym)), ...(includeShared ? [fetchCommonExpenses(organizationId, ym)] : [])]).then(results => results.flat())
      .then(data => {
        if (!current) return;
        setExpenses(data.filter(e => includeShared || !e.shared).sort((a, b) =>
          (b.expenseDate || '').localeCompare(a.expenseDate || '') ||
          String(a.id).localeCompare(String(b.id))
        ));
      })
      .catch(err => { if (current) setError(err.message || 'Could not load expenses.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [financeIds, ym, includeShared, organizationId, reload]);

  const set = (key, value) => setForm(draft => ({ ...draft, [key]: value }));

  function openForm() {
    setEditingExpense(null);
    setForm({ ...newExpense(), allocation: selectedPropertyId });
    setShowForm(true);
  }

  function openEdit(expense) {
    if(expense.category==='goodwill_rent_refund')return toast.error('Review goodwill refunds in Past tenants.');
    if(expense.refundStay) return toast.error('Reverse the linked refund from Paid expenses instead.');
    setEditingExpense(expense);
    setForm({ amount: String(expense.amount), category: expense.category, description: expense.description || '', expenseDate: expense.expenseDate, allocation: expense.shared ? 'common' : expense.propertyId });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeForm() { setEditingExpense(null); setShowForm(false); }

  async function handleAdd(event) {
    event.preventDefault();
    if (postingExpense.current) return;
    const amount = Number(form.amount);
    if (!form.category || !form.expenseDate || !Number.isFinite(amount) || amount <= 0 || (form.category === 'misc' && !form.description.trim())) return;
    postingExpense.current = true;
    setSaving(true);
    try {
      const shared = form.allocation === 'common';
      const propertyId = shared ? (editingExpense?.propertyId && eligibleProperties.some(p => p.id === editingExpense.propertyId) ? editingExpense.propertyId : eligibleProperties[0]?.id || selectedPropertyId) : form.allocation;
      if (!eligibleProperties.some(p => p.id === propertyId)) throw new Error('Choose a valid property.');
      if(isRefund && (!form.refundStay || shared)) throw new Error('Choose a pending refund.');
      const payload = { ...form, amount, shared, refundStay:isRefund?form.refundStay:null,receipt:isRefund?refundReceipt:null };
      if(editingExpense)payload.reason=askReason('Edit expense');
      const item = editingExpense ? await updateExpense(editingExpense.id, propertyId, payload) : await addExpense(propertyId, payload);
      const expenseMonth = item.expenseDate.slice(0, 7);
      if (expenseMonth !== ym) setYm(expenseMonth);
      setReload(n => n + 1);
      setForm({ ...newExpense(), allocation: selectedPropertyId });
      closeForm();
      toast.success(editingExpense ? 'Expense updated' : 'Expense saved');
    } catch (err) {
      toast.error(err.message || 'Could not save expense.');
    } finally {
      postingExpense.current = false;
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    setDeletingId(id);
    try {
      await reverseEntry(organizationId,'expenses',id,expenses.find(e=>e.id===id)?.refundStay?'Reverse refund and restore the pending deposit':'Reverse expense');
      setExpenses(prev => prev.filter(e => e.id !== id));
      toast.success('Expense reversed');
    } catch (err) { toast.error(err.message); }
    finally { setDeletingId(null); }
  }

  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const byCategory = EXPENSE_CATEGORIES.map(cat => ({
    ...cat,
    total: expenses.filter(e => e.category === cat.id).reduce((s, e) => s + e.amount, 0),
    budget: budgets[cat.id] ?? 0,
  })).filter(c => c.total > 0 || c.budget > 0).sort((a, b) => b.total - a.total);

  const catLabel = id => id==='goodwill_rent_refund'?'Goodwill rent refund · Rent reduction':(EXPENSE_CATEGORIES.find(c => c.id === id)?.label ?? id);

  const inputCls = 'mt-1.5 min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 text-base text-ink focus:ring-2 focus:ring-green/30';

  return (
    <div className="flex flex-col gap-3">
      {showForm ? (
        <Card className="overflow-hidden !rounded-[20px] !border-0">
          <FormHeading kind="rent">{editingExpense ? 'Edit expense' : 'Add expense'}</FormHeading>
          <form onSubmit={handleAdd} className="entry-form flex flex-col gap-4 p-4 sm:p-5">
            <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-sm font-medium text-ink sm:col-span-2">Expense belongs to<select required value={form.allocation || ''} onChange={event=>setForm({...form,allocation:event.target.value,refundStay:null,amount:isRefund?'':form.amount})} className={inputCls}><option value="" disabled>Choose property</option>{eligibleProperties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="common">Common · Both properties</option></select>{form.allocation === 'common' && <p className="mt-1 text-xs font-normal text-slate2">Shared across properties in Cash Flow and P&L.</p>}</label>
              <label className="block min-w-0 text-sm font-medium text-ink">
                Amount (₹)
                <input type="number" min="0.01" step="0.01" inputMode="decimal" readOnly={isRefund} value={form.amount}
                  onChange={event => set('amount', event.target.value)} placeholder="0.00" required className={inputCls} />
              </label>
              <label className="block min-w-0 text-sm font-medium text-ink">
                Category
                <select value={form.category} onChange={event=>setForm({...form,category:event.target.value,refundStay:null,amount:isRefund||event.target.value==='deposit_refund'?'':form.amount})} required className={inputCls}>
                  <option value="">Choose a category</option>
                  {EXPENSE_CATEGORIES.filter(c=>!editingExpense||c.id!=='deposit_refund'||editingExpense.category===c.id).map(category => (
                    <option key={category.id} value={category.id}>{category.label}</option>
                  ))}
                </select>
              </label>
              {form.category==='opening_supplier' && <p className="sm:col-span-2 text-sm text-slate2">For supplier bills from before tracking began. Enter the amount paid, payment date, supplier and original bill period. This reduces cash flow only.</p>}
              {isRefund && <div className="sm:col-span-2 space-y-3 rounded-xl bg-mist p-3">
                <label>Pending deposit
                  <select required className={inputCls} value={form.refundStay||''} onChange={e=>{
                    const stay=pending.find(p=>p.id===e.target.value);
                    setForm({...form,refundStay:stay?.id,amount:stay?.deposit_amount||''});
                  }}>
                    <option value="">{form.allocation==='common'?'Choose one property':pending.length?'Select a former tenant':'No pending refunds'}</option>
                    {pending.map(p=><option key={p.id} value={p.id}>{p.tenant?.name} · {p.room?.room_number}/{p.bed?.bed_number} · {p.end_date} · {fmt(p.deposit_amount)}</option>)}
                  </select>
                </label>
                <ReceiptFields value={refundReceipt} onChange={receipt=>set('receipt',receipt)}/>
                <p className="text-xs text-slate2">Save only after paying. This settles the selected deposit.</p>
              </div>}
              <label className="block min-w-0 text-sm font-medium text-ink">
                Date paid
                <input type="date" value={form.expenseDate} max={expenseBusinessDate()}
                  onChange={event => set('expenseDate', event.target.value)} required className={inputCls} />
              </label>
              <label className="block min-w-0 text-sm font-medium text-ink">
                Note <span className="font-normal text-slate2">{form.category === 'misc' ? '(required for Other)' : '(optional)'}</span>
                <input type="text" value={form.description} required={form.category === 'misc'}
                  onChange={event => set('description', event.target.value)} className={inputCls} />
              </label>
            </fieldset>
            <div className="flex gap-2">
              <Btn variant="secondary" disabled={saving} className="min-h-11 flex-1" onClick={closeForm}>Cancel</Btn>
              <Btn type="submit" variant="primary" disabled={saving || !form.category || Number(form.amount) <= 0 || !form.expenseDate || (form.category === 'misc' && !form.description.trim())} className="min-h-11 flex-[2] disabled:opacity-50">
                {saving ? 'Saving…' : editingExpense ? 'Save changes' : 'Save expense'}
              </Btn>
            </div>
          </form>
        </Card>
      ) : (
        <Btn variant="primary" className="min-h-11 w-full" onClick={openForm}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add expense
        </Btn>
      )}
      <MonthNav ym={ym} onChange={setYm} disabled={saving} />
      {error && <div role="alert" className="rounded-xl border border-coral/30 bg-coral/5 p-4 text-sm text-coral">{error}</div>}

      {/* Stats */}
      {(expenses.length > 0 || byCategory.length > 0) && (
        <Card className="overflow-hidden !rounded-[18px] !border-0">
          <div className="today-deck flex flex-wrap items-center justify-between gap-2 p-4">
            <Label>Total recorded payments</Label>
            <span className="font-display text-[30px] font-semibold leading-tight tracking-tight tabular-nums break-words text-coral">{fmt(total, 2)}</span>
          </div>
          <ExpenseBreakdown expenses={expenses} properties={properties} onEdit={canDelete ? openEdit : undefined} />
          {byCategory.length > 0 && (
            <details>
              <summary className="cursor-pointer border-t border-border px-4 py-3 text-sm font-medium text-slate2">Category budgets</summary>
              <div className="divide-y divide-border border-t border-border">
              {byCategory.map(cat => {
                const pct = cat.budget > 0 ? Math.min(100, Math.round((cat.total / cat.budget) * 100)) : Math.round((cat.total / total) * 100);
                const overBudget = cat.budget > 0 && cat.total > cat.budget;
                return (
                  <div key={cat.id} className="px-4 py-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-ink">{cat.label}</span>
                      <div className="flex items-center gap-2">
                        {editingBudget === cat.id ? (
                          <form onSubmit={e => { e.preventDefault(); handleSetBudget(cat.id); }} className="flex items-center gap-1">
                            <input
                              autoFocus
                              type="number"
                              min="0"
                              value={budgetDraft}
                              onChange={e => setBudgetDraft(e.target.value)}
                              placeholder="Budget ₹"
                              className="w-24 rounded border border-border px-2 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-ink/20"
                            />
                            <button type="submit" className="text-xs text-leaf font-semibold px-1">Set</button>
                            <button type="button" onClick={() => setEditingBudget(null)} className="text-xs text-slate2 px-1">✕</button>
                          </form>
                        ) : (
                          <button
                            onClick={() => { setEditingBudget(cat.id); setBudgetDraft(cat.budget > 0 ? String(cat.budget) : ''); }}
                            className="text-[10px] text-slate2 hover:text-ink border border-dashed border-slate2/40 rounded px-1.5 py-0.5"
                          >
                            {cat.budget > 0 ? `Budget: ${fmt(cat.budget)}` : '+ Budget'}
                          </button>
                        )}
                        <span className={`text-sm font-semibold tabular-nums w-20 text-right ${overBudget ? 'text-coral' : 'text-ink'}`}>{fmt(cat.total)}</span>
                      </div>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-border overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${overBudget ? 'bg-coral' : cat.budget > 0 ? 'bg-amber' : 'bg-coral/50'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {cat.budget > 0 && (
                      <p className={`mt-0.5 text-[10px] ${overBudget ? 'text-coral font-semibold' : 'text-slate2'}`}>
                        {overBudget ? `Over by ${fmt(cat.total - cat.budget)}` : `${fmt(cat.budget - cat.total)} remaining`}
                      </p>
                    )}
                  </div>
                );
              })}
              </div>
            </details>
          )}
        </Card>
      )}

      {/* Expense list */}
      <Card className="overflow-hidden !rounded-[18px] !border-0">
        <SectionHeader title="Paid expenses" />
        {loading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate2" /></div>
        ) : expenses.length === 0 ? (
          <EmptyState
            icon={TrendingDown}
            title="No expenses recorded"
            body="Paid expenses for this month will appear here."
          />
        ) : (
          <div className="divide-y divide-border">
            {expenses.map(exp => (
              <div key={exp.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{catLabel(exp.category)}</p>
                  <p className="text-xs text-slate2">{exp.shared ? "Common · " : `${properties.find(p => p.id === exp.propertyId)?.name || "Property"} · `}{exp.expenseDate} {exp.method} {exp.reference}{exp.description ? ` · ${exp.description}` : ''}</p>
                </div>
                <span className="text-sm font-bold tabular-nums text-coral shrink-0">{fmt(exp.amount, 2)}</span>
                {canDelete && !exp.scheduled && !exp.refundStay && exp.category!=='goodwill_rent_refund' && <IconBtn aria-label={`Edit ${catLabel(exp.category)} expense`} onClick={() => openEdit(exp)} disabled={saving}><Pencil className="h-4 w-4" /></IconBtn>}
                {canDelete && !exp.scheduled && exp.category!=='goodwill_rent_refund' && (
                  <IconBtn
                    variant="ghost"
                    aria-label={exp.refundStay?'Reverse deposit refund':'Reverse '+catLabel(exp.category)+' expense'}
                    onClick={() => handleDelete(exp.id)}
                    disabled={deletingId === exp.id}
                    className="text-slate2 hover:text-coral"
                  >
                    {deletingId === exp.id
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : <Trash2 className="h-4 w-4" />}
                  </IconBtn>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ─── P&L Tab ──────────────────────────────────────────────────────────────────

// ─── Income Tab ──────────────────────────────────────────────────────────────

const INCOME_TYPE_CHIPS = [
  ...INCOME_CATEGORIES.map(c => ({ id: c, label: c, type: 'extra_charge' })),
  { id: 'Day Guest', label: 'Day Guest', type: 'day_guest' },
];

const emptyIncomeForm = () => ({
  typeChip: 'Food',
  amount: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), note: '', tenant_id: '',
  name: '', phone: '', daily_rate: '', days: '1',
});

function IncomeTab({ canReverse, financeIds, selectedPropertyId, organizationId, tenants, rentRevision }) {
  const toast = useToast();
  const [ym, setYm] = useState(ymNow);
  const [snapshot,setSnapshot] = useState(null);
  const [readState,setReadState] = useState(null);
  const [readVersion,refreshRecords] = useState(0);
  const scopeKey=[organizationId,ym,...financeIds.slice().sort()].join('|');
  const scopeRef=useRef(scopeKey);scopeRef.current=scopeKey;
  const records=snapshot?.key===scopeKey?snapshot.rows:[];
  const loaded=snapshot?.key===scopeKey;
  const readError=readState?.key===scopeKey?readState.error:'';
  const loading=!loaded&&!readError;
  const refreshing=readState?.key===scopeKey&&readState.loading;
  const posting=useRef(false), reversing=useRef(false);
  const setRecords=fn=>{if(scopeRef.current===scopeKey)setSnapshot(prev=>prev?.key===scopeKey?{key:scopeKey,rows:fn(prev.rows)}:prev);};
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyIncomeForm);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const isDayGuest = form.typeChip === 'Day Guest';

  useEffect(() => {
    if (!selectedPropertyId) return;
    let active=true;
    setReadState({key:scopeKey,loading:true,error:''});
    setConfirmDeleteId(null);
    Promise.all(financeIds.map(id => fetchIncomeRecords(id, ym))).then(results => results.flat())
      .then(rows=>{if(active&&scopeRef.current===scopeKey){setSnapshot({key:scopeKey,rows});setReadState({key:scopeKey,loading:false,error:''});}})
      .catch(err=>{if(active&&scopeRef.current===scopeKey)setReadState({key:scopeKey,loading:false,error:err.message||'Could not load income records.'});});
    return ()=>{active=false;};
  }, [scopeKey, selectedPropertyId, rentRevision, readVersion]);

  const total = records.reduce((s, r) => s + Number(r.amount), 0);
  const byType = [
    ...INCOME_CATEGORIES.map(cat => ({
      label: cat,
      total: records.filter(r => r.type === 'extra_charge' && r.category === cat).reduce((s, r) => s + Number(r.amount), 0),
    })),
    {label:RENT_CYCLE_ADJUSTMENT_CATEGORY,total:records.filter(r=>r.type==='extra_charge'&&r.category===RENT_CYCLE_ADJUSTMENT_CATEGORY).reduce((s,r)=>s+Number(r.amount),0)},
    { label: 'Day Guest', total: records.filter(r => r.type === 'day_guest').reduce((s, r) => s + Number(r.amount), 0) },
  ].filter(c => c.total > 0).sort((a, b) => b.total - a.total);

  async function handleAdd(e) {
    e.preventDefault();
    if(posting.current)return;
    if (isDayGuest) {
      if (!form.name?.trim()) { toast.error('Please enter the guest\'s name.'); return; }
      if (!form.daily_rate || Number(form.daily_rate) <= 0) { toast.error('Enter a daily rate greater than 0.'); return; }
      if (!Number.isSafeInteger(Number(form.days)) || Number(form.days) <= 0) { toast.error('Enter the number of days.'); return; }
    } else {
      if (!form.typeChip) { toast.error('Please select a category.'); return; }
      if (!form.amount || Number(form.amount) <= 0) { toast.error('Enter an amount greater than 0.'); return; }
    }
    if (!form.date) { toast.error('Please select a date.'); return; }
    posting.current=true;setSaving(true);
    try {
      let rec;
      if (isDayGuest) {
        const days = Number(form.days) || 1;
        const dailyRate = Number(form.daily_rate);
        const amount = dailyRate * days;
        rec = await addIncomeRecord(selectedPropertyId, organizationId, {
          type: 'day_guest', amount, daily_rate: dailyRate, days,
          name: form.name, phone: form.phone || null,
          date: form.date, note: form.note || null,
        }, photoFile);
      } else {
        rec = await addIncomeRecord(selectedPropertyId, organizationId, {
          type: 'extra_charge', category: form.typeChip,
          amount: Number(form.amount), date: form.date,
          note: form.note || null, tenant_id: form.tenant_id || null,
        });
      }
      if (rec.date.slice(0, 7) === ym) setRecords(prev => [rec, ...prev.filter(row => row.id !== rec.id)].sort((a, b) => b.date.localeCompare(a.date)));
      else if(scopeRef.current===scopeKey)setYm(rec.date.slice(0, 7));
      refreshRecords(v=>v+1);
      setForm(emptyIncomeForm()); setPhotoFile(null); setPhotoPreview(null); setShowForm(false);
      toast.success('Income recorded');
    } catch (err) { toast.error(err.message); }
    finally { posting.current=false;setSaving(false); }
  }

  async function handleDelete(id) {
    if(reversing.current)return;
    reversing.current=true;setDeletingId(id);
    try {
      await reverseEntry(organizationId,'income',id,'Reverse income');
      setRecords(prev => prev.filter(r => r.id !== id));refreshRecords(v=>v+1);
    } catch (err) { toast.error(err.message); }
    finally { reversing.current=false;setDeletingId(null); }
  }

  const inputCls = 'w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink bg-white';

  return (
    <div className="flex flex-col gap-4">
      <MonthNav ym={ym} onChange={setYm} />

      {/* Stats */}
      {records.length > 0 && (
        <Card className="overflow-hidden !rounded-[18px] !border-0">
          <div className="today-deck flex flex-wrap items-center justify-between gap-2 p-4">
            <Label>Total Income</Label>
            <span className="font-display text-[30px] font-semibold leading-tight tracking-tight tabular-nums break-words text-leaf">{fmt(total)}</span>
          </div>
          {byType.length > 0 && (
            <div className="divide-y divide-border">
              {byType.map(cat => (
                <div key={cat.label} className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-sm text-ink">{cat.label}</span>
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 w-20 rounded-full bg-border overflow-hidden">
                      <div className="h-full rounded-full bg-leaf/60" style={{ width: `${Math.round((cat.total / total) * 100)}%` }} />
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-leaf w-20 text-right">{fmt(cat.total)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Add button / form */}
      {!showForm ? (
        <Btn variant="secondary" className="w-full justify-center gap-2 py-3" onClick={() => setShowForm(true)}>
          <Plus className="h-4 w-4" /> Add Income
        </Btn>
      ) : (
        <Card className="overflow-hidden !rounded-[18px] !border-0">
          <FormHeading kind="receipt" action={<IconBtn aria-label="Close income form" variant="ghost" onClick={() => { setShowForm(false); setForm(emptyIncomeForm()); setPhotoFile(null); setPhotoPreview(null); }}><ChevronLeft className="h-4 w-4" /></IconBtn>}>Add income</FormHeading>
          <form onSubmit={handleAdd} className="entry-form p-4 sm:p-5 flex flex-col gap-4">
            {/* Type chips */}
            <div>
              <Label>Type</Label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {INCOME_TYPE_CHIPS.map(chip => (
                  <button key={chip.id} type="button" onClick={() => set('typeChip', chip.id)}
                    className={`rounded-xl min-h-11 px-3 py-1.5 text-[13px] font-semibold border transition-colors ${form.typeChip === chip.id ? 'bg-tint/10 text-tint border-tint/30' : 'bg-white text-slate2 border-border hover:border-slate2/40'}`}>
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {isDayGuest ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block"><Label>Guest Name</Label>
                    <input required type="text" value={form.name} onChange={e => set('name', e.target.value)} className={`mt-1.5 ${inputCls}`} placeholder="Full name" />
                  </label>
                  <label className="block"><Label>Phone <span className="text-slate2 font-normal">(optional)</span></Label>
                    <input type="tel" value={form.phone} onChange={e => set('phone', e.target.value)} className={`mt-1.5 ${inputCls}`} placeholder="9876543210" inputMode="tel" />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block"><Label>Daily Rate (₹)</Label>
                    <input required type="number" min="1" value={form.daily_rate} onChange={e => set('daily_rate', e.target.value)} className={`mt-1.5 ${inputCls}`} placeholder="300" />
                  </label>
                  <label className="block"><Label>Days</Label>
                    <input required type="number" min="1" value={form.days} onChange={e => set('days', e.target.value)} className={`mt-1.5 ${inputCls}`} />
                  </label>
                  <label className="block"><Label>Date</Label>
                    <input required type="date" value={form.date} onChange={e => set('date', e.target.value)} className={`mt-1.5 ${inputCls}`} />
                  </label>
                </div>
                {form.daily_rate && form.days && (
                  <div className="rounded-lg bg-mist px-3 py-2 flex items-center justify-between">
                    <Label>Total</Label>
                    <span className="text-sm font-bold text-ink tabular-nums">{fmt(Number(form.daily_rate) * Number(form.days))}</span>
                  </div>
                )}
                <div>
                  <Label>ID Photo</Label>
                  <div className="mt-1.5 flex items-center gap-3">
                    <label className="id-capture">
                      <Camera className="h-4 w-4" />{photoPreview ? 'Retake' : 'Capture ID'}
                      <input type="file" accept="image/*" capture="environment" onChange={e => { const f = e.target.files?.[0]; if (f) { setPhotoFile(f); setPhotoPreview(URL.createObjectURL(f)); } }} className="sr-only" />
                    </label>
                    {photoPreview && <img src={photoPreview} alt="ID" className="h-12 w-16 rounded-lg object-cover border border-border" />}
                  </div>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><Label>Amount</Label>
                  <MoneyInput value={form.amount} onChange={v => set('amount', v)} className="mt-1.5" />
                </label>
                <label className="block"><Label>Date</Label>
                  <input required type="date" value={form.date} onChange={e => set('date', e.target.value)} className={`mt-1.5 ${inputCls}`} />
                </label>
              </div>
            )}

            <label className="block">
              <Label>Note <span className="text-slate2 font-normal">(optional)</span></Label>
              <input type="text" value={form.note} onChange={e => set('note', e.target.value)} className={`mt-1.5 ${inputCls}`} placeholder={isDayGuest ? 'e.g. room 2 overnight' : 'e.g. 3 days food'} />
            </label>

            {!isDayGuest && (
              <label className="block">
                <Label>Tenant <span className="text-slate2 font-normal">(optional)</span></Label>
                <select value={form.tenant_id} onChange={e => set('tenant_id', e.target.value)} className={`mt-1.5 ${inputCls} appearance-none`}>
                  <option value="">— None —</option>
                  {tenants.map(t => <option key={t.id} value={t.id}>{t.name} · {t.roomNumber}</option>)}
                </select>
              </label>
            )}

            <div className="flex gap-2">
              <Btn variant="secondary" className="flex-1 justify-center" onClick={() => { setShowForm(false); setForm(emptyIncomeForm()); setPhotoFile(null); setPhotoPreview(null); }}>Cancel</Btn>
              <Btn variant="primary" className="flex-1 justify-center" {...{ type: 'submit' }} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Add
              </Btn>
            </div>
          </form>
        </Card>
      )}

      {/* Records list */}
      <Card className="overflow-hidden !rounded-[18px] !border-0">
        <SectionHeader title="Income Records" />
        {readError&&<div role="alert" className="px-4 py-2 text-sm text-coral">{readError} <button type="button" className="min-h-11 font-semibold underline" onClick={()=>refreshRecords(v=>v+1)}>Retry</button></div>}
        {refreshing&&loaded&&<p role="status" className="px-4 py-2 text-xs text-slate2">Refreshing income…</p>}
        {loading ? (
          <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-slate2"><Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true"/>Loading income…</div>
        ) : records.length === 0 ? (
          readError?null:
          <EmptyState icon={TrendingUp} title="No income recorded" body="Add extra charges or day guests above." />
        ) : (
          <div className="divide-y divide-border">
            {records.map(r => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{r.type === 'day_guest' ? `${r.name} · Day Guest` : r.category===RENT_CYCLE_ADJUSTMENT_CATEGORY&&r.name ? `${r.name} · Rent cycle adjustment` : r.category}</p>
                  <p className="text-xs text-slate2">
                    {r.date}
                    {r.type === 'day_guest' && r.days > 1 && (r.short_stay_request_id ? ` · ${r.days} nights` : ` · ${r.days} days @ ${fmt(r.daily_rate)}/day`)}
                    {r.short_stay_receipt_method && ` · ${r.short_stay_receipt_method}${r.short_stay_receipt_reference?' · '+r.short_stay_receipt_reference:''}`}
                    {r.note && ` · ${r.note}`}
                  </p>
                </div>
                <span className="text-sm font-bold tabular-nums text-leaf shrink-0">{fmt(r.amount)}</span>
                {!canReverse ? null : confirmDeleteId === r.id ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" disabled={!!deletingId} onClick={() => { handleDelete(r.id); setConfirmDeleteId(null); }} className="text-xs font-semibold text-coral hover:underline">Reverse</button>
                    <button type="button" onClick={() => setConfirmDeleteId(null)} className="text-xs text-slate2 hover:underline">Cancel</button>
                  </div>
                ) : (
                  <IconBtn variant="ghost" onClick={() => setConfirmDeleteId(r.id)} disabled={deletingId === r.id} className="text-slate2 hover:text-coral">
                    {deletingId === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </IconBtn>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function PeriodReport({ active, financeIds, includeShared, properties, organizationId, cashFlow,externalRevision=0 }) {
  const [ym,setYm]=useState(ymNow);
  const [report,setReport]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,reload]=useState(0);
  const [revealed,reveal]=useState(false);
  const [reason,setReason]=useState('');
  const key=JSON.stringify([organizationId,ym,revision,externalRevision]);
  useEffect(()=>{
    let current=true;
    setReport(null); setError(''); reveal(false); setReason('');
    if(active) supabase.rpc('finance_period',{company:organizationId,period:ym})
      .then(({data,error})=>{
        if(!current)return;
        if(error)setError(error.message);
        else setReport({key,data});
      }).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[key,organizationId,ym,active]);
  const data=report?.key===key?report.data:null;
  const totals=data && periodTotals(data,financeIds,includeShared);
  async function changePeriod(event){
    event.preventDefault();
    if(busy || !reason.trim())return;
    setBusy(true);setError('');
    try {
      const {error}=await supabase.rpc('finance_period',{company:organizationId,period:ym,
        operation:data.closed?'reopen':'close',expected:data.version,note:reason.trim()});
      if(error)throw error;
      reload(n=>n+1);
    } catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  const nav=<MonthNav ym={ym} onChange={setYm} disabled={busy}/>;
  const failure=error && <Card className="p-4"><p role="alert">{error}</p><Btn onClick={()=>reload(n=>n+1)}>Refresh report</Btn></Card>;
  if(!totals)return <>{nav}{failure || <p role="status" className="p-5 text-center text-slate2">Checking transactions…</p>}</>;
  const {field,credit,cost,running,profit,net}=totals;
  const lines=cashFlow ? [
    ['Bill receipts',credit('receipts')],['Booking advances received',credit('advances')],
    ['Separately confirmed admission fees',credit('fees')],['Separately confirmed deposits',credit('deposits')],
    ['Other income',credit('other')],...(includeShared?[['Owner funding',totals.movement('owner_funding')],['Business loans received',totals.movement('loan_received')]]:[]),['Cash in',totals.inflow,true],
    ['Operating payments',totals.cashCosts],['Deposit and booking refunds',cost('deposit_refund')+cost('booking_refund')],['Goodwill rent refunds',totals.rentRefunds],['Extension overpayment refunds',totals.extensionRefunds],['Legacy loan & EMI',cost('loan_emi')],
    ...(includeShared?[['Business loan principal repaid',totals.loanPrincipal],['Business loan interest paid',totals.financingInterest]]:[]),
    ...(totals.opening ? [['Prior-period settlements',totals.opening]] : []),
    ['Asset purchases',cost('asset_purchase')],['Owner withdrawals',cost('owner_withdrawal')+totals.movement('owner_withdrawal')],['Cash out',totals.outflow,true]
  ] : [
    ['Billed charges',field('gross')],['Approved deductions',-field('deductions')],
    ['Admission, advance and deposit adjustments',field('adjustments')],
    ['Booking cancellation income',field('cancellations')],['Forfeited deposits',field('forfeited')],['Other income',credit('other')],
    ['Goodwill rent refunds',-totals.rentRefunds],['Earned income',totals.earned,true],['Operating costs',running,true],...(includeShared&&totals.financingInterest>0?[['Recorded financing interest (separate)',totals.financingInterest],['Operating profit less recorded interest',totals.profitAfterRecordedInterest,true]]:[])
  ];
  const result=cashFlow?net:profit;
  const unknown=data.properties.some(p=>p.unknown);
  const extensionReview=field('extensionReviewCount');
  return <div className="flex flex-col gap-3">
    {nav}{failure}
    <Card className="today-deck p-5">
      <div className="flex justify-between gap-2"><Label>{cashFlow?'Net cash flow':'Operating profit / loss'}</Label>
        <span className="text-xs font-semibold">{data.closed?'Closed':ym===ymNow()?'Month to date':'Open'}</span></div>
      <button type="button" aria-label={revealed?'Hide result':'Reveal result'} onClick={()=>reveal(v=>!v)}
        className={'my-2 font-display text-3xl font-bold tabular-nums '+(revealed&&result<0?'text-coral':'text-ink')}>
        {revealed?fmt(result,2):'₹ •••••'}</button>
      <p className="text-xs text-slate2">{cashFlow?'Recorded receipts less payments, including owner funding, withdrawals and business loan movements. Internal account transfers are excluded.':'Includes scheduled costs for the service month, even when unpaid. Excludes refundable deposits, owner movements and loan principal. New loan interest is shown separately; legacy EMI may not have a split.'}</p>
      {!cashFlow && totals.operating.some(e=>e.estimated) && <p className="mt-2 text-sm text-due-ink">
        Includes {fmt(totals.operating.filter(e=>e.estimated).reduce((sum,e)=>sum+e.amount,0),2)} in estimated costs.
        {data.closed ? ' Reopen this month to reconcile the actual bill.' : ' In Upcoming payments, use Enter bill for shared kitchen suppliers and Add bill for electricity. Match the service month before closing.'}
      </p>}
      <p className="mt-2 text-sm">{fmt(field('outstanding'),2)} outstanding · {field('pending')} pending deposits</p>
    </Card>
    <Card className="divide-y divide-border px-4">
      {lines.map(([label,value,strong])=><div key={label} className={'flex items-center justify-between gap-4 py-3 text-sm '+(strong?'font-bold':'text-slate2')}>
        <span>{label}</span><span className="shrink-0 tabular-nums">{fmt(value,2)}</span></div>)}
    </Card>
    {!includeShared&&<Card className="overflow-hidden px-4 text-sm">
      <details className="group min-w-0">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-2"><ChevronRight size={15} aria-hidden="true" className="shrink-0 text-slate2 group-open:rotate-90"/>Common costs allocated</span>
          <span className="shrink-0 tabular-nums">{fmt(cashFlow ? totals.shared : totals.operating.filter(e=>e.shared).reduce((n,e)=>n+e.amount,0),2)}</span>
        </summary>
        <div className="space-y-2 border-t border-border pb-3 pt-2">
          <p className="text-xs text-slate2">This property’s share of costs used by both buildings. Already included above.</p>
          {data.properties.map(p=><p key={p.id} className="text-xs text-slate2">{p.name} · {p.beds} bed-days · {p.meals} food days</p>)}
          <p className="text-xs text-slate2">Kitchen costs use food-eligible days; other costs use occupied bed-days. Checkout day is excluded.</p>
          {unknown && <p className="text-xs text-due-ink">Estimated allocation. Unclassified meal plans count as eligible. Transfers use the stay’s recorded property.</p>}
        </div>
      </details>
    </Card>}
    {totals.unallocated>0 && <p role="alert" className="px-2 text-xs text-due-ink">{fmt(totals.unallocated)} in common costs appears only in combined totals.</p>}
    {field('missing')>0 && <p role="alert" className="px-2 text-xs text-due-ink">{field('missing')} active stays have no bill for this month.</p>}
    {cashFlow && !data.closed && includeShared && <>
      {extensionReview>0&&<p className="px-2 text-xs text-due-ink">{extensionReview} extension or related renewal {extensionReview===1?'bill requires':'bills require'} review. {fmt(field('extensionUnallocatedReceipts'))} verified conditional cash is recorded but is not treated as finalized earned rent.</p>}
      <p className="px-2 text-xs text-slate2">Confirmed move-in fees and deposits use the joining date when the receipt date is unknown.</p>
      <MonthlyReview ym={ym} records={[]} incomeRecs={totals.cash.map(row=>({date:row.day,amount:row.value}))} expenses={totals.expenses} financeIds={financeIds} organizationId={organizationId} includeShared/>
    </>}
    <Card className="overflow-hidden"><SectionHeader title={cashFlow?'Payments by category':'Operating costs'}/>
      <ExpenseBreakdown expenses={cashFlow?totals.expenses:totals.operating} properties={properties}/>
    </Card>
    {includeShared && <Card className="space-y-3 p-4">
      <h3 className="font-semibold">Monthly closing · {ymLabel(ym)}</h3>
      {ym===ymNow()?<p className="text-sm text-slate2">Review outstanding balances and deposits. Closing becomes available next month.</p>:
       data.manager && <form className="space-y-3" onSubmit={changePeriod}>
        <p className="text-sm">{data.closed?'Reopening allows corrections across all properties.':'Close all properties together. Outstanding rent can still be collected in a later open month.'}</p>
        <label className="block text-sm">Reason for {data.closed?'reopening':'closing'}
          <input required value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 w-full rounded-xl border border-border p-3" /></label>
        <Btn type="submit" disabled={busy||!reason.trim()}>{busy?'Saving…':data.closed?'Reopen month':'Close month'}</Btn>
      </form>}
      {data.history?.map(h=><p key={h.date} className="break-words text-xs text-slate2">{dateInIndia(new Date(h.date))} · {h.closed?'Closed':'Reopened'} · {h.note}{!h.closed && ' · '+h.changes+' recorded changes'}</p>)}
    </Card>}
  </div>;
}
export default function FinancePage({ active, properties, selectedPropertyId, propertyName, organizationId, tenants, rentRevision, onViewTenant, onPaymentChange, onExtensionChange, onScheduleVacate, onConfirmVacate, onCancelVacateNotice, openTabRequest, onTabChange }) {
  const [scope, setScope] = useState('all');
  const [moneyRevision,setMoneyRevision]=useState(0);
  const [entryProperty, setEntryProperty] = useState('');
  const buildings = useMemo(() => (properties ?? []).filter(p => p.organization_id === organizationId && !p.is_demo), [properties, organizationId]);
  const financeIds = useMemo(() => scope === 'all' && buildings.length ? buildings.map(p => p.id)
    : [buildings.find(p => p.id === scope)?.id ?? selectedPropertyId].filter(Boolean), [scope, buildings, selectedPropertyId]);
  const rentProperties = useMemo(() => financeIds.map(id => properties.find(property => property.id === id)).filter(Boolean), [financeIds, properties]);
  const entryId = scope === 'all' && financeIds.includes(entryProperty) ? entryProperty : financeIds[0];
  const {access,reload}=useFinanceAccess(organizationId,active);
  const [requested, setTab] = useState(openTabRequest?.tab ?? 'overview');
  const [addRequest, setAddRequest] = useState(() => openTabRequest?.action === 'add' ? openTabRequest : null);

  const required={overview:'reports',rent:'collections',income:'income',expenses:'expenses',cash:'reports',pl:'reports',upcoming:'bills',health:'audit',history:'audit'};
  const tabs=SUB_TABS.filter(t=>t.id==='access'?access?.owner:access?.rights?.includes(required[t.id]));
  const tab=tabs.find(t=>t.id===requested)?.id || tabs[0]?.id;
  function changeTab(nextTab) {
    setTab(nextTab);
    onTabChange?.(nextTab);
    setAddRequest(null);
  }

  useEffect(() => {
    if (!openTabRequest) return;
    setTab(openTabRequest.tab);
    if (openTabRequest.tab === 'rent' && ['due','earlier'].includes(openTabRequest.action)) setScope('all');
    setAddRequest(openTabRequest.action === 'add' ? openTabRequest : null);
  }, [openTabRequest]);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink px-0.5 pt-1">Finance</h1>
      {!access ? <p role="status">Checking access…</p> : access.error ? <p role="alert">{access.error} <button onClick={reload}>Retry</button></p> :
       !tabs.length ? <Card className="p-5">Ask the owner to enable finance access. <button onClick={reload}>Refresh</button></Card> :
       <SubNav active={tab} tabs={tabs} onChange={changeTab} />}
      {active && tab==='overview' && <FinanceOverview key={organizationId} company={organizationId} canViewBills={access.rights.includes('bills')}
        onOpen={target=>{setScope('all');changeTab(target);}} />}
      {['health','history','access'].includes(tab)&&<FinanceControls key={organizationId+tab} company={organizationId} tab={tab} access={access} reload={reload} onSelect={changeTab} onTenant={onViewTenant} active={active}/>}
      {['rent', 'expenses', 'income', 'pl', 'cash', 'upcoming'].includes(tab) && buildings.length > 1 && (
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex w-full flex-col gap-1 text-xs font-medium text-slate2 sm:max-w-xs">Finance scope <select className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 py-2 text-ink" value={scope} onChange={e => setScope(e.target.value)}>
            <option value="all">All properties</option>
            {buildings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          {scope === 'all' && tab === 'income' && (
            <label className="flex w-full min-w-0 items-center justify-between gap-3 rounded-xl border border-border bg-white px-3 py-2">
              <span className="min-w-0 text-xs font-medium text-slate2">Record new entries under</span>
              <span className="relative min-w-0 max-w-[55%] shrink-0">
                <select aria-label="Property for new entries" className="min-h-11 w-full appearance-none rounded-lg border border-border bg-mist py-2 pl-3 pr-9 text-sm font-semibold text-ink focus:ring-2 focus:ring-green/30" value={entryId} onChange={e => setEntryProperty(e.target.value)}>
                  {buildings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate2" aria-hidden="true" />
              </span>
            </label>
          )}
        </div>
      )}
      {tab === 'rent' && <RentTab owner={access?.owner===true} organizationId={organizationId} rentProperties={rentProperties} tenants={tenants} rentRevision={rentRevision} onViewTenant={onViewTenant} onPaymentChange={onPaymentChange} onExtensionChange={onExtensionChange} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} checkRequest={['check', 'due','earlier'].includes(openTabRequest?.action) ? openTabRequest : null} />}
      {tab === 'expenses'  && <ExpensesTab key={entryId} organizationId={organizationId} properties={properties} financeIds={financeIds} selectedPropertyId={entryId} propertyName={scope === "all" && buildings.length > 1 ? "All StayB" : buildings.find(p => p.id === entryId)?.name ?? propertyName} addRequest={addRequest} canDelete={access.rights.includes('adjust')} includeShared={scope === 'all'} />}
      {tab === 'income' && <IncomeTab canReverse={access.rights.includes('adjust')} key={entryId} financeIds={financeIds} selectedPropertyId={entryId} organizationId={organizationId} tenants={tenants} rentRevision={rentRevision} />}
      {tab === 'upcoming' && <UpcomingPayments key={organizationId} organizationId={organizationId} buildings={buildings} propertyFilter={scope === 'all' ? null : entryId} canManage={access.rights.includes('bills')} />}
      {tab==='cash'&&scope==='all'&&access?.owner&&<MoneyMovement key={organizationId} company={organizationId} active={active} revision={rentRevision} onChanged={()=>setMoneyRevision(v=>v+1)}/>}
      {(tab === 'pl' || tab === 'cash') && <PeriodReport externalRevision={moneyRevision} cashFlow={tab==='cash'} organizationId={organizationId} properties={properties} active={active} key={tab+financeIds.join(",")} financeIds={financeIds} includeShared={scope === 'all'} />}
    </div>
  );
}
