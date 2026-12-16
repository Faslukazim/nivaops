import StayMessage from './components/StayMessage';
import { dateInIndia } from './utils/receiptDate';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, ReceiptText, UserRound, Loader2, MessageCircle, Phone, X } from 'lucide-react';
import { Btn, IconBtn, StatusBadge, fmt } from './components/ui';
import { fetchTenantPaymentHistory } from './services/paymentService';
import { getIdPhotoUrl } from './services/incomeService';
import { computeTenantStatus, STATUS } from './utils/paymentStatus';
import { calculateMoveInFinancials } from './utils/financialEngine';

const RENT_BADGES = {
  [STATUS.PAID]: { status: 'paid', label: 'Paid' },
  [STATUS.DUE_SOON]: { status: 'pending', label: 'Due soon' },
  [STATUS.DUE_TODAY]: { status: 'pending', label: 'Due today' },
  [STATUS.OVERDUE]: { status: 'overdue', label: 'Overdue' },
  [STATUS.UPCOMING]: { status: 'vacant', label: 'Upcoming' },
};

export function TenantRentStatus({ status }) {
  return <StatusBadge {...RENT_BADGES[status]} />;
}

function formatMonth(month) {
  return new Date(`${month}-02`).toLocaleString('en-IN', { month: 'short', year: 'numeric' });
}

export default function TenantProfile({ tenant, properties, onClose, onOpenRent, onEdit, onVacate, onCancelNotice, onScheduleVacate }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [history, setHistory] = useState(null);
  const [idPhotoUrl, setIdPhotoUrl] = useState(null);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let current = true;
    setHistory(null);
    fetchTenantPaymentHistory(tenant.id)
      .then(records => { if (current) setHistory(records); })
      .catch(() => { if (current) setHistory([]); });
    return () => { current = false; };
  }, [tenant.id]);

  useEffect(() => {
    if (!tenant.id_photo_url) return;
    let current = true;
    getIdPhotoUrl(tenant.id_photo_url).then(url => { if (current) setIdPhotoUrl(url); });
    return () => { current = false; };
  }, [tenant.id_photo_url]);

  const status = computeTenantStatus(tenant);
  const property = properties.find(item => item.id === tenant.propertyId);
  const phone = String(tenant.phone ?? '').replace(/\D/g, '');
  const moveIn = calculateMoveInFinancials(tenant);
  const deposit = moveIn.breakdown.depositAmount;
  const fee = moveIn.breakdown.admissionFee;
  const hasMoveInDetails = deposit > 0 || fee > 0 || moveIn.bookingAdvance > 0;

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-border bg-white p-0 text-ink shadow-lift backdrop:bg-ink/40 sm:inset-y-0 sm:left-auto sm:h-full sm:max-h-none sm:w-96 sm:rounded-none sm:rounded-l-2xl"
    >
      <div>
        <header className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-border today-deck px-4 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words font-display text-[22px] font-bold tracking-tight text-ink">{tenant.name}</h2>
            <p className="mt-0.5 text-sm text-slate2">{property?.name ? `${property.name} · ` : ''}Room {tenant.roomNumber} · Bed {tenant.bedNumber}</p>
          </div>
          <IconBtn onClick={onClose} aria-label="Close tenant profile" className="min-h-11 min-w-11 shrink-0">
            <X className="h-5 w-5" aria-hidden="true" />
          </IconBtn>
        </header>

        <div className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {tenant.noticeEndDate && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber/10 p-3">
              <p className="text-sm font-medium">Moving out on {new Date(tenant.noticeEndDate + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</p>
              <Btn size="sm" className="min-h-11" onClick={() => onCancelNotice(tenant)}>Withdraw notice</Btn>
            </div>
          )}

          <section className="rounded-xl border border-border p-3" aria-label="Rent">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold tabular-nums">{fmt(tenant.monthlyRent, 2)} <span className="text-sm font-normal text-slate2">/ month</span></p>
              <TenantRentStatus status={status} />
            </div>
            {tenant.rentDueDay && <p className="mt-1 text-sm text-slate2">Due on day {tenant.rentDueDay} of each month</p>}
            <Btn variant="primary" className="mt-3 min-h-11 w-full justify-between" onClick={() => onOpenRent(tenant)}>
              View rent
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Btn>
          </section>

          {phone && (
            <div className="flex items-center gap-2">
              <a href={`tel:${tenant.phone}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-white text-sm font-semibold hover:bg-mist">
                <Phone className="h-4 w-4" aria-hidden="true" /> Call
              </a>
              <a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer"
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-leaf/20 bg-leaf/5 text-sm font-semibold text-green-hover hover:bg-leaf/10">
                <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
              </a>
            </div>
          )}

          {phone && <StayMessage phone={tenant.phone}
            text={`Hi ${tenant.name}, welcome to ${property?.name || 'your new home'}! You’re checked in to Room ${tenant.roomNumber}, Bed ${tenant.bedNumber}. If meals are included, we’ll share your private meal link separately. For help with your stay or rent, reply here.`}>
            WhatsApp welcome
          </StayMessage>}

          <details className="group overflow-hidden rounded-[18px] border border-border">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 p-3 text-sm font-semibold text-ink hover:bg-mist group-open:bg-mist [&::-webkit-details-marker]:hidden">
              <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-tint/10 text-tint"><ReceiptText size={17} aria-hidden="true" /></span>
              Payment history
              <ChevronRight size={16} aria-hidden="true" className="ml-auto text-slate2 transition-transform group-open:rotate-90" />
            </summary>
            {history === null ? (
              <div role="status" aria-label="Loading payment history" className="flex justify-center p-3">
                <Loader2 className="h-4 w-4 animate-spin text-slate2" aria-hidden="true" />
              </div>
            ) : history.length === 0 ? (
              <p className="border-t border-border p-3 text-sm text-slate2">No payment records</p>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {history.map((payment, index) => (
                  <li key={`${payment.month}-${index}`} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <span>
                      {formatMonth(payment.month)}
                      {payment.status === 'paid' && payment.paid_at && (
                        <span className="block text-xs text-slate2">Paid {dateInIndia(new Date(payment.paid_at))}</span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
                      {fmt(payment.status === 'paid' ? Number(payment.amount_collected ?? payment.amount) + Number(payment.partial_total || 0) : payment.amount, 2)}
                      <StatusBadge status={payment.status === 'paid' ? 'paid' : 'unpaid'} />
                    </span>
                    {payment.installments?.map(entry => <span key={entry.id} className="w-full break-words text-xs text-slate2">
                      {dateInIndia(new Date(entry.at))} · {fmt(entry.amount,2)} received · {entry.method} {entry.reference}
                    </span>)}
                    {payment.status === 'paid' && payment.receipt_method && <span className="w-full break-words text-xs text-slate2">
                      Final receipt · {fmt(payment.amount_collected,2)} · {payment.receipt_method} {payment.receipt_reference}
                    </span>}
                  </li>
                ))}
              </ul>
            )}
          </details>

          <details className="group overflow-hidden rounded-[18px] border border-border">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 p-3 text-sm font-semibold text-ink hover:bg-mist group-open:bg-mist [&::-webkit-details-marker]:hidden">
              <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-tint/10 text-tint"><UserRound size={17} aria-hidden="true" /></span>
              Tenant details
              <ChevronRight size={16} aria-hidden="true" className="ml-auto text-slate2 transition-transform group-open:rotate-90" />
            </summary>
            <dl className="space-y-2 border-t border-border p-3 text-sm">
              {phone && <div className="flex justify-between gap-2"><dt className="text-slate2">Phone</dt><dd>{tenant.phone}</dd></div>}
              {tenant.joinDate && <div className="flex justify-between gap-2"><dt className="text-slate2">Joined</dt><dd>{tenant.joinDate}</dd></div>}
              {hasMoveInDetails && <div className="flex justify-between gap-2"><dt className="text-slate2">Move-in charges</dt><dd>{fmt(moveIn.totalCharges, 2)}</dd></div>}
              {fee > 0 && <div className="flex justify-between gap-2"><dt className="text-slate2">Admission fee</dt><dd>{fmt(fee, 2)}</dd></div>}
              {deposit > 0 && (
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-slate2">Deposit</dt>
                  <dd>{fmt(deposit, 2)} · {moveIn.depositStatus === 'returned' ? 'Returned' : moveIn.depositStatus === 'forfeited' ? 'Not refundable' : 'Held'}</dd>
                </div>
              )}
              {moveIn.bookingAdvance > 0 && (
                <>
                  <div className="flex justify-between gap-2"><dt className="text-slate2">Booking advance</dt><dd>{fmt(moveIn.bookingAdvance, 2)}</dd></div>
                  {status !== STATUS.PAID && (
                    <div className="flex justify-between gap-2"><dt className="text-slate2">Move-in balance</dt><dd>{fmt(moveIn.balance, 2)}</dd></div>
                  )}
                </>
              )}
              {idPhotoUrl && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate2">ID photo</dt>
                  <dd><a href={idPhotoUrl} target="_blank" rel="noreferrer" className="font-medium text-green-hover hover:underline">View photo</a></dd>
                </div>
              )}
            </dl>
          </details>
          <Btn variant="secondary" className="min-h-11 w-full" onClick={() => onScheduleVacate(tenant)}>{tenant.noticeEndDate ? "Edit vacate notice" : "Schedule vacate"}</Btn>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="secondary" className="min-h-11" onClick={() => onEdit(tenant)}>Edit tenant</Btn>
            <Btn variant="danger" className="min-h-11 border border-border" onClick={() => onVacate(tenant)}>Vacate</Btn>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
