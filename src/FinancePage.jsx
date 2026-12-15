import MenuAction from './components/MenuAction';
import { CalendarDays, ChartColumn, Copy, DoorOpen, Undo2, UserRound } from 'lucide-react';
import { FormHeading } from './components/FormHeading';
import { dateInIndia } from './utils/receiptDate';
// ─── Finance Page ─────────────────────────────────────────────────────────────
// Sub-tabs: Rent | Income | Expenses | P&L
// This is the primary decision-making module for hostel operators.

import { useState, useEffect, useMemo, useRef } from 'react';
import ActionSheet from './components/ActionSheet';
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
  ensurePaymentRecords, fetchPaymentRecords, fetchRentReceipts,
  markRecordPaid, markRecordUnpaid, syncOccupancyPaymentStatus, correctUnpaidRecordDue,
} from './services/paymentService';
import {
  STATUS, computeRecordStatus, computeTenantStatus, recordDaysOverdue, recordDaysUntilDue,
} from './utils/paymentStatus';
import {
  EXPENSE_CATEGORIES,
  fetchExpenses, fetchCommonExpenses, addExpense, updateExpense, deleteExpense,
} from './services/financeService';
import {
  INCOME_CATEGORIES, fetchIncomeRecords, addIncomeRecord, deleteIncomeRecord, uploadIdPhoto,
} from './services/incomeService';
import { reconcileMonthlyAccounts, isBusinessExpense } from './utils/financialEngine';

// ─── Shared helpers ───────────────────────────────────────────────────────────

function ymNow() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
}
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
      <IconBtn aria-label="Previous month" disabled={disabled} onClick={() => onChange(ymPrev(ym))} className="rounded-full hover:bg-black/[0.04]"><ChevronLeft className="h-4 w-4 text-ink" /></IconBtn>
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
  { id: 'rent', label: 'Rent' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'income', label: 'Income' },
  { id: 'pl', label: 'P&L' },
];

function SubNav({ active, onChange }) {
  const moreMenu = useRef(null);
  const report = SUB_TABS.slice(3).find(tab => tab.id === active);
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
      {SUB_TABS.slice(0, 3).map(tab => (
        <button key={tab.id} type="button" aria-current={active === tab.id ? 'page' : undefined}
          onClick={() => select(tab.id)}
          className={`min-h-11 min-w-0 flex-1 rounded-xl px-1 sm:px-4 text-xs sm:text-sm font-semibold ${active === tab.id ? 'bg-white text-ink shadow-card' : 'text-slate2 hover:text-ink'}`}>
          {tab.label}
        </button>
      ))}
      <details ref={moreMenu} className="relative" onKeyDown={event => {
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
          {SUB_TABS.slice(3).map(tab => (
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

function rentRecordDueDate(ym, day) {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(Math.min(Math.max(1, Number(day) || 1), new Date(y, m, 0).getDate())).padStart(2, '0')}`;
}

function RentStatusRow({ organizationId, r, ym, onMarkPaid, onMarkUnpaid, onViewTenant, upiId, onScheduleVacate, onConfirmVacate, onCancelVacateNotice }) {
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
  const renewalOnNotice = notice && notice <= dueDate && !r.isMoveInMonth && st !== STATUS.PAID;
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
          ? <>Paid {dateInIndia(new Date(r.paidAt))} · {fmt(r.amountCollected)} collected · <span className="text-coral">{fmt(r.amount - r.amountCollected)} deducted</span>{r.deductionReason ? ` · ${r.deductionReason}` : ''}</>
          : `Paid ${dateInIndia(new Date(r.paidAt))}`}
      </p>
    );
  } else if (st === STATUS.UPCOMING) {
    statusLine = <p className="text-xs text-slate2">Due on day {r.dueDay ?? 1}</p>;
  }


  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onViewTenant?.(r.tenantId)}
            className="break-words text-left text-sm font-semibold text-ink hover:underline">{r.name}</button>
          <p className="mt-0.5 text-xs text-slate2">{r.propertyName && `${r.propertyName} · `}Room {r.roomNumber} · Bed {r.bedNumber}</p>
        </div>
        <span className="shrink-0 text-base font-semibold tabular-nums text-ink">{fmt(r.amount)}</span>
      </div>
      <div className="mt-1 space-y-1">
        {ym === ymNow() && tenant?.monthlyRent != null && Number(tenant.monthlyRent) !== Number(r.amount) && (
          <p className="text-xs font-medium text-due-ink">
            Monthly rent {fmt(tenant.monthlyRent)} · Billed {fmt(r.amount)}
          </p>
        )}
        {r.bookingAdvance > 0 && r.isMoveInMonth && <p className="text-xs text-slate2">Booking advance credited: <span className="font-semibold text-leaf">{fmt(r.bookingAdvance)}</span></p>}
        {renewalOnNotice ? <p className="text-xs font-semibold text-amber">Renewal on hold — confirm checkout or cancel notice</p> : statusLine}
        {notice && <p className="text-xs font-semibold text-amber">Vacating {new Date(notice + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}{notice <= today ? ' · Checkout pending' : ''}</p>}
      </div>
      <div className="mt-3 flex items-center gap-2">
        {st !== STATUS.PAID ? (
          <>
            {r.phone && !renewalOnNotice && <WhatsAppLink organizationId={organizationId} name={r.name} phone={r.phone} roomNumber={r.roomNumber} bedNumber={r.bedNumber}
              rent={r.amount} label="WhatsApp" upiId={upiId} advance={r.isMoveInMonth ? r.bookingAdvance : 0}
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
            {st === STATUS.PAID && <MenuAction icon={Undo2} danger onClick={() => selectAction(() => setConfirmUndo(true))}>Undo payment</MenuAction>}
            {tenant && <MenuAction icon={DoorOpen} danger onClick={() => selectAction(() => onConfirmVacate?.(tenant))}>Vacate</MenuAction>}
          </div>}
        </ActionSheet>
      </div>
      {confirmUndo && <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-mist px-3 py-2 text-xs">
        <span className="flex-1 text-slate2">Undo payment?</span>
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
          <RentStatusRow organizationId={organizationId} key={r.id} r={r} ym={ym} onMarkPaid={onMarkPaid} onMarkUnpaid={onMarkUnpaid} onViewTenant={onViewTenant} upiId={r.upiId} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} />
        ))}
      </div>
    </div>
  );
}

function RentTab({ organizationId, rentProperties, tenants, onViewTenant, onPaymentChange, checkRequest, onScheduleVacate, onConfirmVacate, onCancelVacateNotice }) {
  const toast = useToast();
  const [ym, setYm] = useState(ymNow);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [collecting, setCollecting] = useState(null);
  const [tab, setTab] = useState('unpaid');
  const [query, setQuery] = useState('');
  const [tenantFilter, setTenantFilter] = useState(null);

  useEffect(() => {
    if (!checkRequest) return;
    const tenant = checkRequest.tenant;
    setTab(tenant && computeTenantStatus(tenant) === STATUS.PAID ? 'paid' : 'unpaid');
    setYm(ymNow());
    setQuery(tenant?.name ?? '');
    setTenantFilter(tenant?.id ?? null);
  }, [checkRequest]);

  useEffect(() => {
    if (!rentProperties.length) { setRecords([]); setLoading(false); return; }
    let current = true;
    setLoading(true);
    setError('');
    setRecords([]);
    Promise.all(rentProperties.map(async property => {
      await ensurePaymentRecords(property.id, ym);
      const rows = await fetchPaymentRecords(property.id, ym);
      return rows.map(row => ({ ...row, propertyId: property.id, propertyName: property.name, upiId: property.upi_id }));
    })).then(groups => groups.flat())
      .then(data => { if (current) setRecords(data); })
      .catch(err => { if (current) setError(err.message || 'Could not load rent.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [rentProperties, ym]);

  const sections = tab === 'paid'
    ? [STATUS.PAID]
    : [STATUS.OVERDUE, STATUS.DUE_TODAY, STATUS.DUE_SOON, 'vacating', STATUS.UPCOMING];
  const tenantById = new Map((tenants ?? []).map(tenant => [tenant.id, tenant]));
  const grouped = Object.fromEntries(sections.map(status => [status, []]));
  const filter = query.trim().toLowerCase();
  for (const record of records) {
    const activeTenant = tenantById.get(record.tenantId);
    const notice = activeTenant?.noticeEndDate;
    const status = record.status !== 'paid' && notice && !record.isMoveInMonth && notice <= rentRecordDueDate(ym, record.dueDay) ? 'vacating' : computeRecordStatus(record, ym);
    const matches = tenantFilter ? record.tenantId === tenantFilter
      : `${record.name} ${record.phone} ${record.propertyName ?? ''} ${record.roomNumber}`.toLowerCase().includes(filter);
    if (grouped[status] && matches) {
      grouped[status].push({ ...record, activeTenant });
    }
  }
  grouped[STATUS.OVERDUE]?.sort((a, b) => recordDaysOverdue(b, ym) - recordDaysOverdue(a, ym));
  grouped[STATUS.DUE_SOON]?.sort((a, b) => recordDaysUntilDue(a) - recordDaysUntilDue(b));
  const matchCount = sections.reduce((sum, status) => sum + grouped[status].length, 0);

  async function syncCurrentTenant(record, status) {
    if (ym !== ymNow()) return;
    try {
      const payment = await syncOccupancyPaymentStatus(record.tenantId, status);
      if (payment) onPaymentChange?.(record.propertyId, record.tenantId, payment);
    } catch {
      toast.error('Rent was updated. The tenant status could not be synced.');
    }
  }

  async function confirmPaid(amountCollected, deductionReason, receiptDate) {
    const record = collecting;
    const paidAt = await markRecordPaid(record.id, amountCollected, deductionReason, receiptDate);
    setRecords(rows => rows.map(row => row.id === record.id
      ? { ...row, status: 'paid', paidAt, amountCollected, deductionReason }
      : row));
    setCollecting(null);
    toast.success('Rent payment recorded');
    void syncCurrentTenant(record, 'Paid');
  }

  async function handleUnpaid(record) {
    try {
      await markRecordUnpaid(record.id);
      setRecords(rows => rows.map(row => row.id === record.id
        ? { ...row, status: 'unpaid', paidAt: null, amountCollected: null, deductionReason: null }
        : row));
      void syncCurrentTenant(record, 'Unpaid');
      toast.success('Payment undone');
    } catch (err) {
      toast.error(err.message || 'Could not undo payment.');
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <section aria-label="Rent records" className="today-deck space-y-3 rounded-[22px] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!loading && !error && (
            <p className="flex flex-wrap items-baseline gap-x-2 font-medium text-slate2">
              <span className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">{matchCount}</span>
              {tab} rent {matchCount === 1 ? 'record' : 'records'}
            </p>
          )}
          <MonthNav ym={ym} onChange={setYm} />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div role="group" aria-label="Payment status" className="grid grid-cols-2 rounded-[14px] bg-ink/[0.05] p-0.5 flex-1">
            {[['unpaid', 'Unpaid'], ['paid', 'Paid']].map(([id, label]) => (
              <button type="button" key={id} aria-pressed={tab === id}
                className="min-h-11 rounded-xl px-4 text-[13px] font-semibold text-slate2 transition-colors hover:text-ink focus-visible:outline-tint aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-card" onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
          <input type="search" aria-label="Search rent by name, phone, or room" placeholder="Search rent"
            value={query} onChange={event => { setQuery(event.target.value); setTenantFilter(null); }}
            className="min-h-11 min-w-0 rounded-[14px] border border-border bg-white px-3 text-sm text-ink focus:ring-2 focus:ring-green/30 sm:w-2/5" />
        </div>
      </section>
      {error ? (
        <div role="alert" className="rounded-xl border border-coral/30 bg-coral/5 p-4 text-sm text-coral">{error}</div>
      ) : loading ? (
        <div role="status" className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-slate2" aria-label="Loading rent" />
        </div>
      ) : matchCount > 0 ? (
        sections.map(status => (
          <RentSection organizationId={organizationId} key={status} title={STATUS_META[status].label} meta={STATUS_META[status]}
            records={grouped[status]} ym={ym}
            onMarkPaid={setCollecting} onMarkUnpaid={handleUnpaid} onViewTenant={onViewTenant} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} />
        ))
      ) : (
        <Card>
          <EmptyState icon={CreditCard}
            title={filter ? 'No matching rent records' : tab === 'paid' ? 'No payments recorded' : 'No unpaid rent records'} />
        </Card>
      )}
      {collecting && (
        <CollectModal
          record={{ ...collecting, bookingAdvance: collecting.isMoveInMonth ? collecting.bookingAdvance : 0 }}
          context={[collecting.propertyName, ymLabel(ym)].filter(Boolean).join(' · ')}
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
      .then(data => { if (current) setExpenses(data.filter(e => includeShared || !e.shared)); })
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
      const payload = { ...form, amount, shared };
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
      await deleteExpense(id);
      setExpenses(prev => prev.filter(e => e.id !== id));
      toast.success('Expense removed');
    } catch (err) { toast.error(err.message); }
    finally { setDeletingId(null); }
  }

  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const byCategory = EXPENSE_CATEGORIES.map(cat => ({
    ...cat,
    total: expenses.filter(e => e.category === cat.id).reduce((s, e) => s + e.amount, 0),
    budget: budgets[cat.id] ?? 0,
  })).filter(c => c.total > 0 || c.budget > 0).sort((a, b) => b.total - a.total);

  const catLabel = id => EXPENSE_CATEGORIES.find(c => c.id === id)?.label ?? id;

  const inputCls = 'mt-1.5 min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 text-base text-ink focus:ring-2 focus:ring-green/30';

  return (
    <div className="flex flex-col gap-3">
      {showForm ? (
        <Card className="overflow-hidden !rounded-[20px] !border-0">
          <FormHeading kind="rent">{editingExpense ? 'Edit expense' : 'Add expense'}</FormHeading>
          <form onSubmit={handleAdd} className="entry-form flex flex-col gap-4 p-4 sm:p-5">
            <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-sm font-medium text-ink sm:col-span-2">Expense belongs to<select required value={form.allocation || ''} onChange={event => set('allocation', event.target.value)} className={inputCls}><option value="" disabled>Choose property</option>{eligibleProperties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="common">Common · Both properties</option></select>{form.allocation === 'common' && <p className="mt-1 text-xs font-normal text-slate2">Counted once in combined accounts, excluded from individual property expenses.</p>}</label>
              <label className="block min-w-0 text-sm font-medium text-ink">
                Amount (₹)
                <input type="number" min="0.01" step="0.01" inputMode="decimal" value={form.amount}
                  onChange={event => set('amount', event.target.value)} placeholder="0.00" required className={inputCls} />
              </label>
              <label className="block min-w-0 text-sm font-medium text-ink">
                Category
                <select value={form.category} onChange={event => set('category', event.target.value)} required className={inputCls}>
                  <option value="">Choose a category</option>
                  {EXPENSE_CATEGORIES.map(category => (
                    <option key={category.id} value={category.id}>{category.label}</option>
                  ))}
                </select>
              </label>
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
            <Label>Total paid expenses</Label>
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
                  <p className="text-xs text-slate2">{exp.shared ? "Common · " : `${properties.find(p => p.id === exp.propertyId)?.name || "Property"} · `}{exp.expenseDate}{exp.description ? ` · ${exp.description}` : ''}</p>
                </div>
                <span className="text-sm font-bold tabular-nums text-coral shrink-0">{fmt(exp.amount, 2)}</span>
                {canDelete && !exp.scheduled && <IconBtn aria-label={`Edit ${catLabel(exp.category)} expense`} onClick={() => openEdit(exp)} disabled={saving}><Pencil className="h-4 w-4" /></IconBtn>}
                {canDelete && !exp.scheduled && (
                  <IconBtn
                    variant="ghost"
                    aria-label={`Remove ${catLabel(exp.category)} expense`}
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

function IncomeTab({ financeIds, selectedPropertyId, organizationId, tenants }) {
  const toast = useToast();
  const [ym, setYm] = useState(ymNow);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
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
    setLoading(true);
    Promise.all(financeIds.map(id => fetchIncomeRecords(id, ym))).then(results => results.flat())
      .then(setRecords).catch(console.error).finally(() => setLoading(false));
  }, [financeIds, ym]);

  const total = records.reduce((s, r) => s + Number(r.amount), 0);
  const byType = [
    ...INCOME_CATEGORIES.map(cat => ({
      label: cat,
      total: records.filter(r => r.type === 'extra_charge' && r.category === cat).reduce((s, r) => s + Number(r.amount), 0),
    })),
    { label: 'Day Guest', total: records.filter(r => r.type === 'day_guest').reduce((s, r) => s + Number(r.amount), 0) },
  ].filter(c => c.total > 0).sort((a, b) => b.total - a.total);

  async function handleAdd(e) {
    e.preventDefault();
    if (isDayGuest) {
      if (!form.name?.trim()) { toast.error('Please enter the guest\'s name.'); return; }
      if (!form.daily_rate || Number(form.daily_rate) <= 0) { toast.error('Enter a daily rate greater than 0.'); return; }
      if (!Number.isSafeInteger(Number(form.days)) || Number(form.days) <= 0) { toast.error('Enter the number of days.'); return; }
    } else {
      if (!form.typeChip) { toast.error('Please select a category.'); return; }
      if (!form.amount || Number(form.amount) <= 0) { toast.error('Enter an amount greater than 0.'); return; }
    }
    if (!form.date) { toast.error('Please select a date.'); return; }
    setSaving(true);
    try {
      let rec;
      if (isDayGuest) {
        const days = Number(form.days) || 1;
        const dailyRate = Number(form.daily_rate);
        const amount = dailyRate * days;
        let photoPath = null;
        if (photoFile && organizationId) {
          const { path } = await uploadIdPhoto(organizationId, crypto.randomUUID(), photoFile);
          photoPath = path;
        }
        rec = await addIncomeRecord(selectedPropertyId, organizationId, {
          type: 'day_guest', amount, daily_rate: dailyRate, days,
          name: form.name, phone: form.phone || null,
          date: form.date, note: form.note || null, id_photo_url: photoPath,
        });
      } else {
        rec = await addIncomeRecord(selectedPropertyId, organizationId, {
          type: 'extra_charge', category: form.typeChip,
          amount: Number(form.amount), date: form.date,
          note: form.note || null, tenant_id: form.tenant_id || null,
        });
      }
      if (rec.date.slice(0, 7) === ym) setRecords(prev => [rec, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
      else setYm(rec.date.slice(0, 7));
      setForm(emptyIncomeForm()); setPhotoFile(null); setPhotoPreview(null); setShowForm(false);
      toast.success('Income recorded');
    } catch (err) { toast.error(err.message); }
    finally { setSaving(false); }
  }

  async function handleDelete(id) {
    setDeletingId(id);
    try {
      await deleteIncomeRecord(id);
      setRecords(prev => prev.filter(r => r.id !== id));
    } catch (err) { toast.error(err.message); }
    finally { setDeletingId(null); }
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
        {loading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate2" /></div>
        ) : records.length === 0 ? (
          <EmptyState icon={TrendingUp} title="No income recorded" body="Add extra charges or day guests above." />
        ) : (
          <div className="divide-y divide-border">
            {records.map(r => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{r.type === 'day_guest' ? `${r.name} · Day Guest` : r.category}</p>
                  <p className="text-xs text-slate2">
                    {r.date}
                    {r.type === 'day_guest' && r.days > 1 && ` · ${r.days} days @ ${fmt(r.daily_rate)}/day`}
                    {r.note && ` · ${r.note}`}
                  </p>
                </div>
                <span className="text-sm font-bold tabular-nums text-leaf shrink-0">{fmt(r.amount)}</span>
                {confirmDeleteId === r.id ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" onClick={() => { handleDelete(r.id); setConfirmDeleteId(null); }} className="text-xs font-semibold text-coral hover:underline">Delete</button>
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

function PLTab({ active, financeIds, includeShared, properties, organizationId }) {
  const [ym, setYm] = useState(ymNow);
  const [records, setRecords] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [incomeRecs, setIncomeRecs] = useState([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [rentBilled, setRentBilled] = useState(0);
  const requestKey = JSON.stringify([financeIds, ym, includeShared, retry]);

  useEffect(() => {
    if (!financeIds.length) return;
    let active = true;
    setError('');
    Promise.all([
      id => fetchRentReceipts(id, ym),
      id => fetchPaymentRecords(id, ym, { includeFormer: true }),
      id => fetchExpenses(id, ym),
      id => fetchIncomeRecords(id, ym),
    ].map((read, index) => Promise.all([...financeIds.map(read), ...(index === 2 && includeShared ? [fetchCommonExpenses(organizationId, ym)] : [])]).then(results => results.flat())))
      .then(([recs, billed, exps, incs]) => {
        if (!active) return;
        setRecords(recs);
        setRentBilled(billed.reduce((sum, record) => sum + record.amount, 0));
        setExpenses([...new Map(exps.filter(e => includeShared || !e.shared).map(e=>[e.id,e])).values()]);
        setIncomeRecs(incs);
      })
      .catch(() => { if (active) setError('Could not load the figures for this month and scope.'); })
      .finally(() => { if (active) setLoadedKey(requestKey); });
    return () => { active = false; };
  }, [financeIds, ym, includeShared, requestKey]);

  const recon = useMemo(() => {
    return reconcileMonthlyAccounts({
      paymentRecords: records,
      expenses,
      incomeRecords: incomeRecs,
      yearMonth: ym,
    });
  }, [records, expenses, incomeRecs, ym]);

  const paidRecords = records.filter(r => r.status === 'paid');
  const rentCollected = recon.inflow.rentCollected;
  const rentDeductions = recon.inflow.rentDeductions;
  const otherIncome = recon.inflow.otherIncome;

  const totalIncome = rentCollected + otherIncome;
  const totalExpenses = recon.outflow.operationalExpenses;
  const netProfit = totalIncome - totalExpenses;




  const [revealedMonth, setRevealedMonth] = useState(null);
  useEffect(() => {
    if (!active) setRevealedMonth(null);
  }, [active]);
  const profitVisible = active && revealedMonth === ym;

  const profitColor = netProfit >= 0 ? 'text-leaf' : 'text-coral';
  const profitLabel = netProfit >= 0 ? 'Net Profit' : 'Net Loss';
  const hasData = totalIncome > 0 || totalExpenses > 0 || rentBilled > 0;

  return (
    <div className="flex flex-col gap-4">
      <MonthNav ym={ym} onChange={month => { setRevealedMonth(null); setYm(month); }} />

      {loadedKey !== requestKey && financeIds.length ? (
        <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate2" /></div>
      ) : error ? (
        <Card className="p-4">
          <p role="alert">{error}</p>
          <Btn className="mt-3" onClick={() => setRetry(value => value + 1)}>Retry</Btn>
        </Card>
      ) : !hasData ? (
        <Card>
          <EmptyState icon={TrendingUp} title="No data for this month" body="Collect rent and add expenses to see your P&L statement." />
        </Card>
      ) : (
        <>
          {/* Net result — big call-out */}
          <div className={`rounded-xl border-2 px-5 py-4 text-center ${!profitVisible ? 'border-border bg-white' : netProfit >= 0 ? 'border-leaf/30 bg-leaf/5' : 'border-coral/30 bg-coral/5'}`}>
            <Label>{profitVisible ? profitLabel : "Net Profit"}{ym === ymNow() ? " so far" : ""}</Label>
            <p className="mt-1 text-xs text-slate2">Recorded income minus business expenses, including EMI</p>
            <button
              type="button"
              aria-label={profitVisible ? 'Hide net result' : 'Show net result'}
              onClick={() => setRevealedMonth(profitVisible ? null : ym)}
              className={`mt-1 min-h-11 rounded-md px-2 text-4xl font-bold tabular-nums focus-visible:outline focus-visible:outline-2 ${profitVisible ? profitColor : 'text-ink'}`}
            >
              {profitVisible ? fmt(Math.abs(netProfit)) : '₹*****'}
            </button>
            <p className="mt-1 text-xs text-slate2">{ymLabel(ym)}</p>
          </div>

          <Card className="today-deck flex flex-wrap items-center justify-between gap-3 p-5 !rounded-[22px] !border-0">
            <div>
              <p className="font-semibold">Rent billed for {ymLabel(ym)}</p>
              <p className="text-xs text-slate2">Total from rent records for this billing month</p>
            </div>
            <span className="font-display text-[30px] font-semibold leading-tight tracking-tight tabular-nums break-words">{fmt(rentBilled)}</span>
          </Card>

          {/* Income section */}
          <Card className="overflow-hidden !rounded-[18px] !border-0">
            <div className="px-4 py-2.5 border-b border-border flex items-center justify-between">
              <Label>Recorded income</Label>
              <span className="text-sm font-bold text-leaf tabular-nums">{fmt(totalIncome)}</span>
            </div>
            <div className="divide-y divide-border">
              <div className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm text-ink">Rent received by payment date</p>
                  <p className="text-xs text-slate2">{paidRecords.length} rent payment{paidRecords.length === 1 ? "" : "s"}</p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-ink">{fmt(rentCollected)}</span>
              </div>
              {rentDeductions > 0 && (
                <div className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm text-coral">Deductions</p>
                    <p className="text-xs text-slate2">adjustments from rent</p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums text-coral">−{fmt(rentDeductions)}</span>
                </div>
              )}
              {otherIncome > 0 && (
                <div className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm text-ink">Extra Charges & Day Guests</p>
                    <p className="text-xs text-slate2">{incomeRecs.length} record{incomeRecs.length !== 1 ? 's' : ''}</p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums text-ink">{fmt(otherIncome)}</span>
                </div>
              )}
            </div>
          </Card>

          <MonthlyReview ym={ym} records={records} expenses={expenses} incomeRecs={incomeRecs} financeIds={financeIds} organizationId={organizationId} includeShared={includeShared}/>
          {/* Expenses section */}
          <Card className="overflow-hidden !rounded-[18px] !border-0">
            <div className="px-4 py-2.5 border-b border-border flex items-center justify-between">
              <Label>Operating expenses</Label>
              <span className="text-sm font-bold text-coral tabular-nums">{fmt(totalExpenses)}</span>
            </div>
            {totalExpenses === 0 ? (
              <div className="px-4 py-4 text-sm text-slate2">
                No expenses recorded for this month. Go to the Expenses tab to add them.
              </div>
            ) : (
              <ExpenseBreakdown expenses={expenses.filter(isBusinessExpense)} properties={properties} />
            )}
          </Card>
        </>
      )}
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────

export default function FinancePage({ active, properties, selectedPropertyId, propertyName, organizationId, tenants, onViewTenant, onPaymentChange, onScheduleVacate, onConfirmVacate, onCancelVacateNotice, openTabRequest, onTabChange, canDelete = true, canManageBills = false }) {
  const [scope, setScope] = useState('all');
  const [entryProperty, setEntryProperty] = useState('');
  const buildings = useMemo(() => (properties ?? []).filter(p => p.organization_id === organizationId && !p.is_demo), [properties, organizationId]);
  const financeIds = useMemo(() => scope === 'all' && buildings.length ? buildings.map(p => p.id)
    : [buildings.find(p => p.id === scope)?.id ?? selectedPropertyId].filter(Boolean), [scope, buildings, selectedPropertyId]);
  const rentProperties = useMemo(() => financeIds.map(id => properties.find(property => property.id === id)).filter(Boolean), [financeIds, properties]);
  const entryId = scope === 'all' && financeIds.includes(entryProperty) ? entryProperty : financeIds[0];
  const [tab, setTab] = useState(() => {
    const saved = localStorage.getItem('stayops_finance_tab');
    return openTabRequest?.tab ?? (SUB_TABS.some(item => item.id === saved) ? saved : 'rent');
  });
  const [addRequest, setAddRequest] = useState(() => openTabRequest?.action === 'add' ? openTabRequest : null);

  function changeTab(nextTab) {
    setTab(nextTab);
    onTabChange?.(nextTab);
    setAddRequest(null);
    localStorage.setItem('stayops_finance_tab', nextTab);
  }

  useEffect(() => {
    if (!openTabRequest) return;
    setTab(openTabRequest.tab);
    setAddRequest(openTabRequest.action === 'add' ? openTabRequest : null);
    localStorage.setItem('stayops_finance_tab', openTabRequest.tab);
  }, [openTabRequest]);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink px-0.5 pt-1">Finance</h1>
      <SubNav active={tab} onChange={changeTab} />
      {['rent', 'expenses', 'income', 'pl', 'upcoming'].includes(tab) && buildings.length > 1 && (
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
      {tab === 'rent' && <RentTab organizationId={organizationId} rentProperties={rentProperties} tenants={tenants} onViewTenant={onViewTenant} onPaymentChange={onPaymentChange} onScheduleVacate={onScheduleVacate} onConfirmVacate={onConfirmVacate} onCancelVacateNotice={onCancelVacateNotice} checkRequest={openTabRequest?.action === 'check' ? openTabRequest : null} />}
      {tab === 'expenses'  && <ExpensesTab key={entryId} organizationId={organizationId} properties={properties} financeIds={financeIds} selectedPropertyId={entryId} propertyName={scope === "all" && buildings.length > 1 ? "All StayB" : buildings.find(p => p.id === entryId)?.name ?? propertyName} addRequest={addRequest} canDelete={canDelete} includeShared={scope === 'all'} />}
      {tab === 'income' && <IncomeTab key={entryId} financeIds={financeIds} selectedPropertyId={entryId} organizationId={organizationId} tenants={tenants} />}
      {tab === 'upcoming' && <UpcomingPayments key={organizationId} organizationId={organizationId} buildings={buildings} propertyFilter={scope === 'all' ? null : entryId} canManage={canManageBills} />}
      {tab === 'pl' && <PLTab organizationId={organizationId} properties={properties} active={active} key={financeIds.join(",")} financeIds={financeIds} includeShared={scope === 'all'} />}
    </div>
  );
}
