import { paymentDraft } from '../utils/paymentMessage';
import { EXTENSION_DAY_RATES, extensionQuote, latestRenewal } from '../utils/extension';
// ─── NivaOps shared primitives ───────────────────────────────────────────────
// Single source of truth for all reusable UI elements.
// Import from here, never redefine inline.

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, MessageCircle, CheckCircle2, LogOut, Link2, X, UserMinus } from 'lucide-react';
import { createPaymentLink } from '../services/paymentLinkService';
import { fetchCurrentMonthPaymentRecord } from '../services/paymentService';
import { dateInIndia } from '../utils/receiptDate';
import { useToast } from '../lib/toast.jsx';

// ─── SignOutBtn ───────────────────────────────────────────────────────────────
// Opens a modal confirmation dialog before signing out.

export function SignOutBtn({ onSignOut, className = '' }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={`flex items-center gap-1.5 text-xs font-semibold text-slate2 hover:text-ink transition-colors ${className}`}
      >
        <LogOut className="h-3.5 w-3.5" />
        Sign out
      </button>

      {open && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/30 "
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white border border-black/[0.08] shadow-2xl p-6"
            onClick={e => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-ink text-center">Sign out?</h2>
            <p className="mt-1.5 text-sm text-slate2 text-center">You'll need to sign in again to access your workspace.</p>
            <div className="mt-6 flex gap-3">
              <button
                onClick={() => setOpen(false)}
                className="flex-1 rounded-xl border border-black/[0.08] py-2.5 text-sm font-semibold text-slate2 hover:bg-[#F5F5F7] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => { setOpen(false); onSignOut(); }}
                className="flex-1 rounded-xl bg-coral py-2.5 text-sm font-bold text-white hover:bg-coral/90 shadow-sm transition-colors"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

// ─── fmt ─────────────────────────────────────────────────────────────────────

const currencyFormatters = new Map();
export function fmt(value, maximumFractionDigits = 0) {
  if (!currencyFormatters.has(maximumFractionDigits)) currencyFormatters.set(maximumFractionDigits, new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits }));
  return currencyFormatters.get(maximumFractionDigits).format(Number(value || 0));
}

// ─── Label ───────────────────────────────────────────────────────────────────
// Use for all field labels, section headings, stat titles.

export function Label({ children, className = '' }) {
  return (
    <span className={`field-caption text-xs font-medium leading-snug text-slate2 ${className}`}>
      {children}
    </span>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────
// Base surface. Always use this — never raw div with bg-white + border.

export function Card({ children, className = '' }) {
  return (
    <div className={`rounded-2xl bg-white shadow-card border border-border ${className}`}>
      {children}
    </div>
  );
}

// ─── SectionHeader ───────────────────────────────────────────────────────────
// Card header row with optional right-side action.

export function SectionHeader({ title, action }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/[0.06]">
      <h2 className="min-w-0 text-sm font-semibold text-ink">{title}</h2>
      {action}
    </div>
  );
}

// ─── Btn ─────────────────────────────────────────────────────────────────────
// Base button. Use variant prop for hierarchy.
// variant: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'

export function Btn({ children, className = '', variant = 'ghost', size = 'md', ...props }) {
  const variants = {
    primary:        'bg-green hover:bg-green-hover text-white font-semibold shadow-sm transition-colors duration-150',
    secondary:      'bg-white hover:bg-mist border border-border text-ink font-semibold transition-colors duration-150',
    ghost:          'bg-transparent hover:bg-black/[0.04] text-slate2 hover:text-ink font-medium transition-all duration-150',
    destructive:    'bg-coral/10 hover:bg-coral/20 text-coral border border-coral/20 font-semibold transition-all duration-150',
    danger:         'text-coral hover:bg-coral/10',
    success:        'text-leaf hover:bg-leaf/10',
    'filled-success': 'bg-leaf text-white hover:bg-leaf/90 shadow-sm',
  };
  const sizes = {
    sm:   'min-h-9 px-3 py-1.5 text-xs rounded-lg',
    md:   'min-h-11 px-4 py-2 text-sm rounded-xl',
    lg:   'min-h-12 px-5 py-2.5 text-sm rounded-xl',
    icon: 'p-2.5 rounded-xl',   // 40px effective tap target — minimum for mobile
  };
  return (
    <button
      type="button"
      className={`inline-flex max-w-full items-center justify-center gap-1.5 font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

// ─── LoadingBtn ──────────────────────────────────────────────────────────────
// Btn that shows spinner + disables itself while loading.

export function LoadingBtn({ children, loading = false, loadingText, className = '', variant = 'primary', size = 'md', disabled = false, ...props }) {
  return (
    <Btn variant={variant} size={size} className={className} {...props} disabled={loading || disabled} aria-busy={loading || props['aria-busy']}>
      {loading && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}
      {loading ? (loadingText ?? children) : children}
    </Btn>
  );
}

// ─── IconBtn ─────────────────────────────────────────────────────────────────
// Icon-only button with correct 40px tap target.

export function IconBtn({ children, className = '', variant = 'ghost', title, ...props }) {
  return (
    <Btn variant={variant} size="icon" title={title} aria-label={title} className={`min-h-11 min-w-11 shrink-0 ${className}`} {...props}>
      {children}
    </Btn>
  );
}

// ─── VacateModal ─────────────────────────────────────────────────────────────
// Shared vacate/advance-notice dialog — used from Tenants tab, tenant profile,
// and Rooms tab so every "Vacate" action goes through the same date + deposit
// flow instead of each surface having its own (possibly immediate-only) path.
export function VacateModal({ tenant, booking, onConfirm, onCancel, saving, scheduleOnly = false, initialDate }) {
  const today = dateInIndia();
  const dialog = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  const [endDate, setEndDate] = useState(() => scheduleOnly ? (initialDate && initialDate >= today ? initialDate : today) : (tenant.noticeEndDate && tenant.noticeEndDate<=today ? tenant.noticeEndDate : today));
  const [extended,setExtended]=useState(Boolean(tenant.extensionFrom && tenant.extensionFrom<endDate));
  const noRenewal=endDate && tenant.joinDate && endDate.slice(0,7)>tenant.joinDate.slice(0,7)
    && Number(endDate.slice(8))<=Number(tenant.rentDueDay || 1);
  const [renewal,setRenewal]=useState(tenant.extensionFrom || latestRenewal(endDate,tenant.rentDueDay));
  const [proratedNoFood,setProratedNoFood]=useState(Boolean(tenant.extensionDailyRate == null && tenant.extensionNoFood));
  const [dailyRate,setDailyRate]=useState(tenant.noticeEndDate && tenant.extensionFrom ? tenant.extensionDailyRate ?? null : null);
  const noFood=dailyRate === null ? proratedNoFood : dailyRate===EXTENSION_DAY_RATES.bedOnly;
  const quotedCredit=tenant.noticeDepositAction==='adjusted' && tenant.depositStatus==='held' && tenant.extensionFrom && tenant.extensionFrom<tenant.noticeEndDate;
  const [decision,setDecision]=useState(() => quotedCredit ? (scheduleOnly ? 'adjusted' : '') : 'later');
  const [confirmed,setConfirmed]=useState(false);
  const [billRetry,setBillRetry]=useState(0);
  const [submitError,setSubmitError]=useState('');
  const inFlight=useRef(false);
  const [rentReceipt,setRentReceipt]=useState({method:'UPI',reference:''});
  const [refundReceipt,setRefundReceipt]=useState({method:'UPI',reference:''});
  const credit=decision==='adjusted'?Number(tenant.depositAmount):0;
  const quote=extensionQuote(tenant.monthlyRent,renewal,endDate,noFood,credit,dailyRate);
  const quoteReady = quote.valid && renewal>tenant.joinDate && renewal===latestRenewal(endDate,tenant.rentDueDay);
  const extraStart = renewal ? new Date(renewal+'T00:00:00Z').toLocaleDateString('en-IN', {day:'numeric',month:'short',timeZone:'UTC'}) : '—';
  const hasDeposit = tenant.depositAmount > 0;
  const conflict=booking && endDate>booking.expected_join_date;
  const [bills,setBills]=useState(null);
  useEffect(()=>{setConfirmed(false);},[bills,decision,rentReceipt,refundReceipt,renewal,noFood,dailyRate,extended,endDate,booking?.expected_join_date]);
  useEffect(()=>{
    if(scheduleOnly)return;
    let current=true;
    import('../services/paymentService').then(m=>m.fetchTenantPaymentHistory(tenant.id))
      .then(rows=>{if(current)setBills(rows);}).catch(()=>{if(current)setBills(false);});
    return ()=>{current=false;};
  },[tenant.id,scheduleOnly,billRetry]);
  const previous=Array.isArray(bills)?bills.filter(p=>p.status==='unpaid' && p.month<endDate.slice(0,7)):[];
  const monthBill=Array.isArray(bills) && bills.find(p=>p.month===endDate.slice(0,7) && p.status==='unpaid');
  const untouched=monthBill && !monthBill.paid_at && monthBill.amount_collected==null && !Number(monthBill.partial_total) && !monthBill.installments?.length;
  const depositAlreadySettled = hasDeposit && ['returned','forfeited','adjusted'].includes(tenant.depositStatus);
  const depositHeld = hasDeposit && tenant.depositStatus === 'held';
  const financialChange = extended || decision !== 'later';
  const disabled = saving || conflict || !endDate
    || (scheduleOnly ? endDate < today : !Array.isArray(bills) || (financialChange && !confirmed)
      || endDate > today || (tenant.joinDate && endDate < tenant.joinDate))
    || (extended && !quoteReady) || !decision || (decision==='adjusted' && (!depositHeld || !extended));
  const dateLabel = date => new Date(date+'T00:00:00Z')
    .toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  async function submitCheckout() {
    if (disabled || inFlight.current) return;
    inFlight.current=true;
    setSubmitError('');
    try {
      await onConfirm({ endDate, depositAction:decision, stay:tenant.occupancyId, renewal:extended?renewal:null,
        noFood:extended&&noFood, dailyRate:extended?dailyRate:null, confirmed:extended?quote.due:0,
        rentReceipt, refundReceipt, expectedRent:tenant.monthlyRent, expectedDeposit:tenant.depositAmount || 0 });
    } catch (error) {
      setSubmitError(error?.message || 'Could not save. Please try again.');
    } finally {
      inFlight.current=false;
    }
  }

  const inputCls = 'block box-border w-full min-w-0 max-w-full rounded-lg border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink bg-white';

  // Rendered via portal into document.body — this modal can be triggered from
  // inside a swipe-to-reveal wrapper with a permanent CSS transform on it.
  // A transform on any ancestor traps position:fixed children inside that
  // ancestor's box instead of the viewport, so without the portal this modal
  // would render squeezed inside the card instead of full-screen.
  return createPortal(
    <dialog ref={dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}
      onClick={event => { if (event.target === event.currentTarget && !saving) onCancel(); }}
      className="vacate-sheet fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:max-w-sm sm:rounded-[24px]">
      <div className="min-w-0 pb-[env(safe-area-inset-bottom)]">
        {/* Header */}
        <div className="today-deck flex items-center justify-between px-5 py-4">
          <div>
            <h2 id={titleId} className="font-display text-[22px] font-bold tracking-tight text-ink">{scheduleOnly ? (tenant.noticeEndDate ? 'Edit Vacate Notice' : 'Schedule Vacate') : 'Checkout'}</h2>
            <p className="text-xs text-slate2 mt-0.5">{tenant.name} · Room {tenant.roomNumber} Bed {tenant.bedNumber}</p>
          </div>
          <IconBtn aria-label="Close" variant="ghost" disabled={saving} onClick={() => { if (!saving) onCancel(); }}><X className="h-4 w-4" /></IconBtn>
        </div>

        <div className="entry-form flex min-w-0 flex-col gap-4 p-4">
          {/* End date */}
          <label className="block">
            <Label>Move-out date</Label>
            <input
              type="date"
              value={endDate}
              min={scheduleOnly ? today : tenant.joinDate || undefined}
              max={scheduleOnly ? undefined : today}
              onChange={e => {
                const date=e.target.value;
                setEndDate(date);
                setConfirmed(false);
                if(extended && date<=renewal){
                  setExtended(false);
                  if(decision==='adjusted')setDecision(!scheduleOnly && quotedCredit ? '' : 'later');
                }
                setRenewal(latestRenewal(date,tenant.rentDueDay));
              }}
              className={`mt-1.5 ${inputCls}`}
            />
            {(scheduleOnly || endDate > today) && <p className="mt-1 text-xs text-amber">Bed stays occupied until you confirm checkout. Existing payments and deposits are unchanged.</p>}
          </label>
          {booking?.expected_join_date && <p className="text-sm font-medium">
            Next booking · {dateLabel(booking.expected_join_date)}
            {conflict && <span className="block text-coral" role="alert">Move-out must be on or before the next arrival.</span>}
          </p>}
          {!scheduleOnly && (bills===null ? <p role="status" className="text-xs text-slate2">Checking rent…</p> :
            bills===false ? <div role="alert" className="text-sm text-coral">Couldn’t check rent. <button type="button" className="min-h-11 underline"
              onClick={()=>{setBills(null);setBillRetry(v=>v+1);}}>Retry</button></div> :
              (previous.length>0 || (monthBill&&!extended) || noRenewal) && <div className="rounded-xl bg-mist p-3 text-sm">
                {previous.length>0 && <p>Earlier rent stays due · {fmt(previous.reduce((sum,p)=>sum+Number(p.amount),0),2)}</p>}
                {monthBill && !extended ? <p>{untouched && endDate.slice(0,7)>tenant.joinDate?.slice(0,7) && Number(endDate.slice(8))<=Number(monthBill.due_day || tenant.rentDueDay || 1)
                  ? 'Unused renewal will be cancelled' : 'This month stays due · '+fmt(monthBill.amount,2)}</p> :
                  noRenewal && !extended && <p>No new renewal charge.</p>}
              </div>)}
          {!scheduleOnly && depositAlreadySettled && <p className="text-xs text-slate2">Deposit {tenant.depositStatus === 'returned' ? 'already refunded' : tenant.depositStatus==='adjusted' ? 'already adjusted' : 'already forfeited'}.</p>}
          <div className="space-y-3 rounded-2xl border border-border p-3 text-sm">
            <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" checked={extended}
              onChange={e=>{setExtended(e.target.checked);setDecision(!scheduleOnly && quotedCredit ? '' : 'later');setConfirmed(false);}} />Charge for extra nights</label>
            {extended && <>
              {scheduleOnly ? <p>Extra nights start · <strong>{extraStart}</strong></p> :
                <label className="block">Extra nights start
                  <input className={inputCls} type="date" min={tenant.joinDate} max={endDate} value={renewal}
                    onChange={e=>{setRenewal(e.target.value);setConfirmed(false);}} />
                </label>}
              {scheduleOnly ? <label className="block">Extension rate
                <select className={inputCls} value={dailyRate ?? ''} onChange={e=>setDailyRate(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Prorated monthly rent</option>
                  <option value={EXTENSION_DAY_RATES.bedOnly}>₹350/day · Without food</option>
                  <option value={EXTENSION_DAY_RATES.withFood}>₹450/day · With food</option>
                </select>
              </label> : dailyRate !== null && <p>Saved rate · {fmt(dailyRate)}/day · {noFood ? 'Without food' : 'With food'}</p>}
              {dailyRate === null && <label className="flex gap-2"><input type="checkbox" checked={proratedNoFood}
                onChange={e=>{setProratedNoFood(e.target.checked);setConfirmed(false);}} />Without food · ₹2,000 per 30 days</label>}
              {!quoteReady && <p role="alert" className="text-sm text-coral">
                {credit>0 && quote.due<0 ? 'The deposit exceeds the charge. Leave the refund pending.'
                  : 'Choose a move-out date 1–31 nights after the rent cycle starts, after admission.'}
              </p>}
            </>}
            {depositHeld && scheduleOnly && extended && <div className="space-y-2">
              <label className="flex gap-2"><input type="checkbox" checked={decision==='adjusted'}
                onChange={e=>{setDecision(e.target.checked?'adjusted':'later');setConfirmed(false);}} />
                Include agreed deposit adjustment · {fmt(tenant.depositAmount)}
              </label>
              <p className="text-xs text-slate2">Quote only. Deposit remains held; no payment or refund is recorded. Confirm the actual settlement separately.</p>
            </div>}
            {depositHeld && !scheduleOnly && <label className="block">Deposit · {fmt(tenant.depositAmount)}
              {quotedCredit && <span className="block py-1 text-xs text-amber">Notice quoted a deposit deduction. Verify actual payment and choose the settlement explicitly. Do not refund the same deposit twice.</span>}
              <select className={inputCls} value={decision} onChange={e=>{setDecision(e.target.value);setConfirmed(false);}}>
                {quotedCredit && <option value="" disabled>Choose settlement action</option>}
                <option value="later">Refund pending</option>
                <option value="returned">Refund paid today · create expense</option>
                {extended && <option value="adjusted">Apply deposit to extension</option>}
                <option value="forfeited">Forfeit deposit</option>
              </select>
            </label>}
            {!scheduleOnly && <>
              {extended && quote.due>0 && <><p>Rent received today</p><ReceiptFields value={rentReceipt} onChange={setRentReceipt}/></>}
              {decision==='returned' && <><p>Refund paid today</p><ReceiptFields value={refundReceipt} onChange={setRefundReceipt}/></>}
              {financialChange && <label className="flex gap-2"><input type="checkbox" disabled={!Array.isArray(bills)} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
                I confirm the charges and deposit action above.
              </label>}
            </>}
          </div>

          {!scheduleOnly && <p className="text-xs text-slate2">{booking ? 'The next booking stays reserved.' : 'This bed becomes available after checkout.'}</p>}
          {extended && quoteReady && <div aria-live="polite" className="rounded-xl bg-mist p-3 text-sm tabular-nums">
            {dailyRate === null ? <p>{quote.days} {quote.days===1 ? 'night' : 'nights'} at prorated rent · {fmt(quote.gross,2)}</p> :
              <p>{quote.days} {quote.days===1 ? 'night' : 'nights'} × {fmt(dailyRate)} = <strong>{fmt(quote.gross,2)}</strong></p>}
            {quote.food>0 && <p>Food deduction −{fmt(quote.food,2)}</p>}
            {credit>0 && <p>Deposit credit −{fmt(credit)}</p>}
            <p className="font-semibold text-ink">{scheduleOnly ? 'To collect by '+dateLabel(renewal) : 'Rent to record'} · {fmt(quote.due)}</p>
            {scheduleOnly && <p className="mt-1 text-xs text-slate2">This saves a payment request only. Do not mark the regular monthly bill paid for an extension.</p>}
          </div>}
          {submitError && <p role="alert" className="rounded-xl bg-coral/10 p-3 text-sm text-coral">{submitError}</p>}
          <div className="flex gap-2">
            <Btn variant="secondary" disabled={saving} className="flex-1 justify-center" onClick={onCancel}>Cancel</Btn>
            <Btn
              variant={scheduleOnly ? 'primary' : 'danger'}
              className="flex-1 justify-center"
              disabled={disabled}
              onClick={submitCheckout}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserMinus className="h-4 w-4" />}
              {scheduleOnly || endDate > today ? 'Save notice' : 'Confirm checkout'}
            </Btn>
          </div>
        </div>
      </div>
    </dialog>,
    document.body
  );
}

// ─── StatusBadge ─────────────────────────────────────────────────────────────
// Single source of truth for all status chips.
// status: 'paid' | 'unpaid' | 'vacant' | 'full' | 'empty' | 'partial'

export function StatusBadge({ status, label }) {
  const styles = {
    paid:     'bg-leaf/10 text-leaf border border-leaf/20',
    unpaid:   'bg-coral/10 text-coral border border-coral/20',
    vacant:   'bg-black/[0.04] text-slate2 border border-black/[0.06]',
    full:     'bg-leaf/10 text-leaf border border-leaf/20',
    empty:    'bg-black/[0.04] text-slate2 border border-black/[0.06]',
    partial:  'bg-amber/10 text-amber border border-amber/20',
    free:     'bg-leaf/10 text-leaf border border-leaf/20',
    active:   'bg-leaf/10 text-leaf border border-leaf/20',
    overdue:  'bg-coral/10 text-coral border border-coral/20',
    pending:  'bg-amber/10 text-amber border border-amber/20',
    occupied: 'bg-black/[0.06] text-ink border border-black/[0.08]',
  };
  const defaultLabels = {
    paid: 'Paid', unpaid: 'Unpaid', vacant: 'Vacant',
    full: 'Full', empty: 'Empty', partial: 'Partial', free: 'Free',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-wide shrink-0 ${styles[status] ?? 'bg-black/[0.04] text-slate2 border border-black/[0.06]'}`}>
      {label ?? defaultLabels[status] ?? status}
    </span>
  );
}

// ─── PaymentToggleBtn ─────────────────────────────────────────────────────────
// Mark paid / unpaid toggle. Used in TenantCard, BedRow, PaymentsPage.

export function PaymentToggleBtn({ isPaid, onMarkPaid, onMarkUnpaid, showLabel = false }) {
  return (
    <IconBtn
      variant={isPaid ? 'danger' : 'success'}
      title={isPaid ? 'Mark unpaid' : 'Mark paid'}
      onClick={() => isPaid ? onMarkUnpaid() : onMarkPaid()}
      size={showLabel ? 'sm' : 'icon'}
    >
      <CheckCircle2 className="h-4 w-4" />
      {showLabel && <span>{isPaid ? 'Unpaid' : 'Paid'}</span>}
    </IconBtn>
  );
}

// ─── WhatsAppLink ─────────────────────────────────────────────────────────────
// Consistent WA reminder link. Used in TenantCard, BedRow, PaymentsPage, RoomDetail.

export function WhatsAppLink({ name, phone, roomNumber, bedNumber, rent, label, upiId, advance, billMonth, organizationId, extension, partialTotal, className = '' }) {
  if (!isValidPhone(phone)) return null;
  const msg = paymentDraft({name,roomNumber,bedNumber,rent,upiId,advance,billMonth,organizationId,extension,partialTotal});
  if (!msg) return null;
  const href = `https://wa.me/${normalizePhone(phone).slice(1)}?text=${encodeURIComponent(msg)}`;
  const description=extension?'WhatsApp additional stay charge':'WhatsApp rent reminder';
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={description}
      aria-label={description}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-[#25D366]/10 text-[#15803D] border border-[#25D366]/25 hover:bg-[#25D366]/20 transition-all active:scale-95 ${label ? 'px-3 py-1.5 text-xs font-semibold' : 'p-2'} ${className}`}
    >
      <MessageCircle className="h-4 w-4 shrink-0 text-[#25D366]" />
      {label && <span>{label}</span>}
    </a>
  );
}

// ─── PaymentLinkBtn ───────────────────────────────────────────────────────────
// Generates (or reuses) a Razorpay payment link for a tenant's current-month
// rent, and copies it to the clipboard. Drop-in anywhere a tenant/amount is
// known — Tenants, Rooms, Dashboard, Finance, TenantProfile — it resolves
// its own payment_records row on demand so callers don't need to already
// have one. Silently disabled (renders nothing) if Razorpay isn't configured
// or the tenant has no phone on file.

export function PaymentLinkBtn({ propertyId, tenantId, phone, name, amount, label, className = '' }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!phone) return null;

  async function handle() {
    // Copying must happen synchronously inside the click handler with no
    // `await` before it — iOS Safari silently drops clipboard permission
    // once a promise has resolved, so a copy attempted right after an
    // async fetch/create-link call fails invisibly. So: the click that
    // generates the link only generates it; copying always happens on a
    // fresh, later click once `link` is already known.
    if (link) {
      try {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        toast.success(`Payment link copied for ${name}`);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setFailed(true);
        toast.error('Could not copy — try again');
      }
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const record = await fetchCurrentMonthPaymentRecord(propertyId, tenantId);
      if (!record) throw new Error('No rent record found for this tenant.');
      if(record.extensionProjection||record.ordinaryActionAllowed!==true)throw new Error('Review the extension in Finance before creating a payment link.');

      const targetAmount = (amount != null && Number(amount) > 0) ? Number(amount) : Number(record.amount || 0);

      if (record.status === 'paid') throw new Error('This rent is already paid.');
      if (Math.round(targetAmount * 100) !== Math.round(Number(record.amount) * 100)) {
        throw new Error('The displayed balance differs from the rent invoice. Review the invoice in Finance before creating a link.');
      }

      setLink(record.payment_link || await createPaymentLink({
        paymentRecordId: record.id,
        tenantName: name,
        phone,
        amount: targetAmount,
        description: 'Monthly rent',
      }));
      toast.success(`Payment link ready for ${name} — tap again to copy`);
    } catch (err) {
      console.error('PaymentLinkBtn failed:', err.message);
      setFailed(true);
      toast.error(err.message || 'Could not generate payment link');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handle}
      disabled={busy}
      title={link ? 'Tap to copy payment link' : failed ? 'Could not generate link — try again' : 'Generate Razorpay payment link'}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full transition-all active:scale-95 ${
        link ? 'bg-leaf/10 text-leaf hover:bg-leaf/20 border border-leaf/20' : failed ? 'text-coral hover:bg-coral/10' : 'bg-black/[0.04] text-slate2 hover:bg-black/[0.08] hover:text-ink border border-black/[0.06]'
      } ${label ? 'px-3 py-1.5 text-xs font-semibold' : 'p-2.5'} ${className}`}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
      {label && <span>{copied ? 'Copied!' : link ? 'Copy link' : failed ? 'Retry' : label}</span>}
    </button>
  );
}

// ─── PageLoader ───────────────────────────────────────────────────────────────
// Centered spinner. Single pattern for all loading states.

export function PageLoader() {
  return (
    <div role="status" aria-label="Loading workspace" className="space-y-3 py-2"><div className="flex items-center gap-2 px-1 text-sm text-slate2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true"/>Loading workspace…</div><div aria-hidden="true" className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[0,1,2,3].map(i=><div key={i} className="rounded-xl border border-border bg-white p-4 space-y-3"><div className="h-3 w-2/3 rounded bg-surface"/><div className="h-6 w-1/2 rounded bg-surface"/></div>)}</div><div aria-hidden="true" className="rounded-2xl border border-border bg-white p-4 space-y-4">{[0,1,2].map(i=><div key={i} className="h-10 rounded-lg bg-surface"/>)}</div></div>
  );
}

// ─── InlineLoader ─────────────────────────────────────────────────────────────
// For card-level loading (e.g. BedGrid).

export function InlineLoader({ text = 'Loading…' }) {
  return (
    <div className="flex items-center gap-2 p-4 text-sm text-slate2">
      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
      {text}
    </div>
  );
}

// ─── StatCard ─────────────────────────────────────────────────────────────────
// Used in StatStrip (dashboard) and RoomsPage summary.

export function StatCard({ label, value, sub, color = 'text-ink' }) {
  return (
    <Card className="p-4">
      <Label>{label}</Label>
      <p className={`mt-1.5 break-words text-lg sm:text-lg sm:text-xl font-semibold tabular-nums tracking-tight break-words ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate2">{sub}</p>}
    </Card>
  );
}

// ─── EmptyState ───────────────────────────────────────────────────────────────
// Consistent empty state. icon, title required. body and action optional.

export function EmptyState({ icon: Icon, title, body, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center gap-2">
      {Icon && <Icon className="h-7 w-7 text-slate2/30 mb-1" />}
      <p className="text-sm font-semibold text-ink">{title}</p>
      {body && <p className="text-sm text-slate2">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

// ─── StatStrip ────────────────────────────────────────────────────────────────
// One card, divided grid. Use instead of multiple StatCards in a row.
// Pass stats as array: [{ label, value, sub?, color? }]

const STAT_TONES = {
  mint: 'bg-white',
  blue: 'bg-white',
  amber: 'bg-white',
  violet: 'bg-white',
  rose: 'bg-white',
  neutral: 'bg-white',
};

export function StatStrip({ stats }) {
  return (
    <Card className="overflow-hidden">
      <div className="grid grid-cols-2 gap-px bg-black/[0.06] sm:grid-cols-4">
        {stats.map(s => {
          const Tile = s.onClick ? "button" : "div";
          return <Tile key={s.label} {...(s.onClick ? { type: "button", onClick: s.onClick, "aria-label": s.actionLabel } : {})} className={`min-w-0 ${STAT_TONES[s.tint] ?? "bg-white"} px-3 py-3 sm:px-4 sm:py-4 text-left ${s.onClick ? "cursor-pointer hover:brightness-[.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-leaf" : ""}`}>
            <Label>{s.label}</Label>
            <p className={`mt-1.5 text-xl font-bold tabular-nums tracking-tight ${s.color ?? 'text-ink'}`}>{s.value}</p>
            {s.sub && <p className="mt-0.5 text-xs text-slate2">{s.sub}</p>}
          </Tile>;
        })}
      </div>
    </Card>
  );
}

// ─── HeroStatStrip ────────────────────────────────────────────────────────────
// Dark tinted variant of StatStrip for the Dashboard's primary "today" panel —
// each tile tinted by meaning (green=good/money, amber=needs attention,
// coral=urgent, neutral=informational). Pass stats as
// [{ label, value, sub?, tint? }] where tint is 'neutral' | 'green' | 'amber' | 'coral'.

const HERO_TINTS = {
  neutral: { bg: 'bg-white/[0.06]', text: 'text-white', sub: 'text-white/50' },
  green:   { bg: 'bg-leaf/[0.20]',  text: 'text-[#4ADE80]',  sub: 'text-[#4ADE80]/70' },
  amber:   { bg: 'bg-amber/[0.18]', text: 'text-[#FCD34D]', sub: 'text-[#FCD34D]/70' },
  coral:   { bg: 'bg-coral/[0.18]', text: 'text-[#FCA5A5]', sub: 'text-[#FCA5A5]/70' },
};

export function HeroStatStrip({ title = 'Today', stats }) {
  return (
    <div className="rounded-2xl bg-[#16181D] border border-white/10 p-5 shadow-[0_4px_24px_rgba(0,0,0,0.12)]">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-white/40 mb-4">{title}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(s => {
          const t = HERO_TINTS[s.tint ?? 'neutral'];
          return (
            <div key={s.label} className={`rounded-xl p-4 ${t.bg} border border-white/[0.05]`}>
              <p className={`text-[11px] font-medium mb-1.5 ${t.sub}`}>{s.label}</p>
              <p className={`text-2xl font-bold tabular-nums tracking-tight ${t.text}`}>{s.value}</p>
              {s.sub && <p className={`text-[11px] mt-0.5 ${t.sub}`}>{s.sub}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── ConfirmInline ────────────────────────────────────────────────────────────
// Inline confirm row. Replaces one-off confirm patterns.
// Wrap the normal row content and show this when confirming.

export function ConfirmInline({ message, onConfirm, onCancel, confirmLabel = 'Confirm', className = '' }) {
  return (
    <div className={`flex items-center gap-3 px-4 py-3 bg-coral/5 ${className}`}>
      <p className="text-sm text-ink flex-1">{message}</p>
      <Btn variant="secondary" size="sm" onClick={onCancel}>Cancel</Btn>
      <Btn variant="danger" size="sm"
        className="bg-coral text-white hover:bg-coral/90"
        onClick={onConfirm}
      >
        {confirmLabel}
      </Btn>
    </div>
  );
}

// ─── normalizePhone / isValidPhone ───────────────────────────────────────────
// Store explicit international numbers as entered, and default local numbers to India.
export function normalizePhone(raw) {
  const phone = String(raw ?? '').trim().replace(/[\s()\u200b-\u200f\u202a-\u202e\u2066-\u2069-]/g, '');
  if (/^\+[1-9]\d*$/.test(phone)) return phone;
  if (/^00[1-9]\d*$/.test(phone)) return `+${phone.slice(2)}`;
  if (/^91\d{10}$/.test(phone)) return `+${phone}`;
  return /^\d{10}$/.test(phone) ? `+91${phone}` : '';
}

export function isValidPhone(raw) {
  const phone = normalizePhone(raw);
  if (phone.startsWith('+91')) return /^\+91[6-9]\d{9}$/.test(phone);
  return /^\+[1-9]\d{6,14}$/.test(phone);
}

// ─── MoneyInput ───────────────────────────────────────────────────────────────
// [-] value [+] with ₹500 step. Hides native spinners. Large touch targets.

export function MoneyInput({ value, onChange, min = 0, max = Infinity, label, className = '' }) {
  const num = Number(value) || 0;
  const adjust = delta => onChange(String(Math.min(max, Math.max(min, Math.round((num + delta) * 100) / 100))));
  return (
    <div className={`money-control flex items-center rounded-lg border border-border bg-white overflow-hidden ${className}`}>
      <button
        type="button"
        aria-label="Decrease by ₹500"
        onClick={() => adjust(-500)}
        className="flex items-center justify-center w-12 self-stretch text-2xl font-light text-slate2 hover:bg-mist active:bg-border transition-colors shrink-0 select-none"
      >
        −
      </button>
      <input
        type="number"
        step="any"
        inputMode="decimal"
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-label={label}
        min={min}
        max={Number.isFinite(max) ? max : undefined}
        onKeyDown={e => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          adjust(e.key === 'ArrowUp' ? 500 : -500);
        }}
        className="flex-1 min-w-0 text-center text-sm font-bold text-ink bg-transparent py-3 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label="Increase by ₹500"
        onClick={() => adjust(500)}
        className="flex items-center justify-center w-12 self-stretch text-2xl font-light text-slate2 hover:bg-mist active:bg-border transition-colors shrink-0 select-none"
      >
        +
      </button>
    </div>
  );
}

// ─── CollectModal ─────────────────────────────────────────────────────────────
// Mark-paid modal: captures amount collected + optional deduction reason.
// record: { amount, name, roomNumber, bedNumber, bookingAdvance, totalCharges }

const DEDUCTION_REASONS = ['Food not taken', 'Home leave', 'Temporary discount', 'Adjustment', 'Other'];

export function ReceiptFields({ value, onChange, requireMethod = false }) {
  return <div className="grid gap-2 sm:grid-cols-2">
    <label className="text-sm font-medium">Payment method
      <select className="mt-1 min-h-11 w-full rounded-xl border border-border bg-white px-3" value={value.method} required={requireMethod}
        onChange={e => onChange({...value, method:e.target.value})}>
        {requireMethod && <option value="" disabled>Select method</option>}
        {['UPI','Cash','Bank transfer','Other'].map(m => <option key={m}>{m}</option>)}
      </select>
    </label>
    <label className="text-sm font-medium">Reference (optional)
      <input className="mt-1 min-h-11 w-full rounded-xl border border-border bg-white px-3" maxLength={100}
        value={value.reference} onChange={e => onChange({...value, reference:e.target.value})} />
    </label>
  </div>;
}

export function CollectModal({ record, context, onConfirm, onCancel, onCorrectDue, chooseReceiptDate = false }) {
  const dialog = useRef(null);
  const saving = useRef(false);
  const titleId = useId();
  const [receipt, setReceipt] = useState({method:'UPI',reference:''});
  const [amount, setAmount] = useState(String(record.amount));
  const today = dateInIndia();
  const [receiptDate, setReceiptDate] = useState(today);
  const [editingDue, setEditingDue] = useState(false);
  const [correctedDue, setCorrectedDue] = useState(String(record.amount));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amountPaise = Math.round(Number(amount) * 100);
  const duePaise = Math.round(Number(record.amount) * 100);
  const deductionPaise = duePaise - amountPaise;
  const partial = deductionPaise > 0 && reason === 'partial';
  const [warning,setWarning]=useState(null);
  const [verified,setVerified]=useState(false);
  const signature=JSON.stringify([record.id,record.amount,receipt.method,receipt.reference,receiptDate,amount,reason]);
  const duplicate=warning?.code==='P4102' && warning.signature===signature;
  const settled=warning?.code==='P4101';
  const blocked=settled || (duplicate && !verified);
  const canSave = Number.isSafeInteger(amountPaise) && amountPaise > 0 && deductionPaise >= 0
    && (deductionPaise === 0 || Boolean(reason));

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canSave || editingDue || saving.current || blocked) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onConfirm(amountPaise / 100, deductionPaise > 0 && !partial ? reason : null, chooseReceiptDate ? receiptDate : undefined, {...receipt, partial, confirmDuplicate:duplicate && verified});
    } catch (err) {
      setVerified(false);
      if (err.code==='P4101' || err.code==='P4102') {
        setWarning({code:err.code,message:err.message,signature});
        return;
      }
      setError(err.message || 'Could not record the payment.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!saving.current) onCancel(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-h-[90dvh] max-w-none overflow-hidden rounded-t-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-0 sm:m-auto sm:max-w-sm sm:rounded-2xl"
    >
      <form onSubmit={handleSubmit} className="entry-form flex max-h-[89dvh] flex-col">
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">
          <div className="today-deck -mx-5 -mt-5 p-5">
            <h2 id={titleId} className="font-display text-[22px] font-bold tracking-tight">Record payment</h2>
            <p className="mt-1 break-words text-sm text-slate2">{record.name} · Room {record.roomNumber} · Bed {record.bedNumber}</p>
            {context && <p className="mt-0.5 break-words text-sm text-slate2">{context}</p>}
          </div>

          <div className="rounded-xl bg-mist p-3">
            {record.bookingAdvance > 0 && (
              <div className="mb-2 space-y-1 border-b border-border pb-2 text-sm text-slate2">
                {record.totalCharges != null && <p>Move-in charges {fmt(record.totalCharges, 2)}</p>}
                <p>Booking advance credited {fmt(record.bookingAdvance, 2)}</p>
              </div>
            )}
            <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
              <span>Amount due</span>
              <span className="flex items-center gap-2">
                <span className="text-lg tabular-nums">{fmt(record.amount, 2)}</span>
                {onCorrectDue && !editingDue && (
                  <Btn type="button" size="sm" disabled={busy} onClick={() => {
                    setCorrectedDue(String(record.amount));
                    setEditingDue(true);
                  }}>Edit</Btn>
                )}
              </span>
            </p>
          </div>

          {editingDue && (
            <div className="rounded-xl border border-border p-3">
              <p className="text-sm font-medium">Correct amount due</p>
              <div className="mt-2 flex items-center gap-2">
                <MoneyInput label="Corrected amount due" min={0.01} value={correctedDue}
                  onChange={setCorrectedDue} className="min-w-0 flex-1" />
                <Btn type="button" disabled={busy || !(Number(correctedDue) > 0)} onClick={async () => {
                  if (saving.current) return;
                  saving.current = true;
                  setBusy(true);
                  setError('');
                  try {
                    const due = await onCorrectDue(Number(correctedDue));
                    setAmount(String(due));
                    setEditingDue(false);
                    setReason('');
                  } catch {
                    setError('Could not correct the amount due. Refresh and try again.');
                  } finally {
                    saving.current = false;
                    setBusy(false);
                  }
                }} className="shrink-0">Save due</Btn>
              </div>
              <Btn type="button" disabled={busy} onClick={() => setEditingDue(false)}>Discard edit</Btn>
            </div>
          )}
          <p className="text-sm text-slate2">Verify the bank credit before saving.</p>
          <div className="rounded-xl border border-border">
            <fieldset disabled={busy || editingDue} className="space-y-3 p-3">
              <div>
                <p className="mb-1.5 text-sm font-medium">Amount received (₹)</p>
                <MoneyInput label="Amount received" min={0.01} max={duePaise / 100}
                  value={amount} onChange={v => { setAmount(v); setReason(''); }} />
              </div>
              <ReceiptFields value={receipt} onChange={setReceipt} />
              {chooseReceiptDate && (
                <label className="block text-sm font-medium">
                  Receipt date
                  <input type="date" required min="2026-12-01" max={today} value={receiptDate}
                    onChange={event => setReceiptDate(event.target.value)}
                    className="mt-1.5 block min-h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3 text-base" />
                </label>
              )}
              {deductionPaise > 0 && (
                <label className="block text-sm font-medium">
                  How should we handle the remaining {fmt(deductionPaise / 100, 2)}?
                  <select value={reason} onChange={event => setReason(event.target.value)} required
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-border bg-white px-3 text-base">
                    <option value="">Choose an action</option>
                    <option value="partial">Partial payment · keep balance due</option>
                    <optgroup label="Approve deduction and close bill">
                    {DEDUCTION_REASONS.map(item => <option key={item}>{item}</option>)}
                    </optgroup>
                  </select>
                  {reason && <span className="block mt-2 text-sm text-slate2">{partial ? 'Balance stays due' : 'Bill closes with an approved deduction'} · {fmt(deductionPaise / 100, 2)}</span>}
                </label>
              )}
              {!canSave && deductionPaise <= 0 && (
                <p className="text-sm text-coral">Enter an amount between {fmt(0.01, 2)} and {fmt(duePaise / 100, 2)}.</p>
              )}
            </fieldset>
          </div>
          {error && <p role="alert" className="text-sm text-coral">{error}</p>}
        </div>

        {(duplicate || settled) && <div className="mx-5 rounded-xl bg-amber-50 p-3 text-sm text-ink">
          <p role="alert" className="font-semibold">{warning.message}</p>
          {duplicate && <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)} />
            I checked the transfer and this entry is intentional.
          </label>}
        </div>}
        <div className="flex shrink-0 gap-2 border-t border-border bg-white px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Btn variant="secondary" disabled={busy} onClick={onCancel} className="min-h-11 flex-1">Cancel</Btn>
          <Btn type="submit" variant="primary" disabled={busy || editingDue || !canSave || blocked} className="min-h-11 min-w-0 flex-[2] break-words disabled:opacity-50">
            {busy ? 'Saving…' : canSave ? `Record ${fmt(amountPaise / 100, 2)}` : 'Record payment'}
          </Btn>
        </div>
      </form>
    </dialog>,
    document.body
  );
}
