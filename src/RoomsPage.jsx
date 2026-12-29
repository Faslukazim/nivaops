import { extensionMessageContext } from './utils/paymentMessage';
import { noticeRenewal } from './utils/noticeRenewal';
import { checkInStatus } from './utils/checkInStatus';

import { BookingWhatsApp, stayBOrg } from './BookingWhatsApp'
import StayMessage from './components/StayMessage';
import MenuAction from './components/MenuAction';
import { ArrowRightLeft, CalendarDays, DoorOpen, Undo2, UserRound } from 'lucide-react';
import { FormHeading } from './components/FormHeading';
import { isAcRoom, AC_MONTHLY_RENT } from './utils/roomPricing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ActionSheet from './components/ActionSheet';
import { useToast } from './lib/toast.jsx';
import { ArrowLeft, MoreHorizontal, BedDouble, Bookmark, Check, ChevronDown, ChevronRight, Loader2, Search, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { fetchRoomsWithOccupants, createRoom, deleteRoom, deleteBed, updateRoomNumber } from './services/propertyService';
import { vacateTenant, giveVacateNotice, cancelVacateNotice, moveTenant, updateTenant } from './services/tenantService';
import TemporaryPlacementPreview from './components/TemporaryPlacementPreview';
import { cancelBooking } from './services/bookingService';
import { fetchCurrentMonthPaymentRecord, markRecordPaid, markRecordUnpaid, correctUnpaidRecordDue } from './services/paymentService';
import { logActivity } from './services/activityService';
import { calculateMoveInFinancials } from './utils/financialEngine';
import { getAvailability } from './utils/availability';
import { supabase } from './lib/supabase';
import { dateInIndia } from './utils/receiptDate';
import {
  fmt, Label, Card, SectionHeader, Btn, IconBtn,
  StatusBadge, WhatsAppLink,
  PageLoader, ConfirmInline, EmptyState, CollectModal, VacateModal,
} from './components/ui';

// ─── Occupancy bar ────────────────────────────────────────────────────────────


function formatRentMonth(month) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' });
}

function roomRentFinancials(occupancy, bookingAdvance) {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  const isMoveInMonth = occupancy.start_date?.startsWith(month);
  return calculateMoveInFinancials({
    monthlyRent: occupancy.monthly_rent,
    admissionFee: isMoveInMonth ? occupancy.admission_fee : 0,
    depositAmount: isMoveInMonth && !occupancy.deposit_pre_accounted ? occupancy.deposit_amount : 0,
    bookingAdvance: isMoveInMonth ? bookingAdvance : 0,
    paymentStatus: occupancy.payment_status,
  });
}

function formatJoinDate(dateStr) {
  if (!dateStr) return '';
  try {
    const parts = String(dateStr).split('-');
    if (parts.length === 3) {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      }
    }
    return dateStr;
  } catch {
    return dateStr;
  }
}

// ─── Room card ────────────────────────────────────────────────────────────────

function RoomCard({ room, isSelected, onClick }) {
  const occupied = room.beds.filter(b => b.tenant).length;
  const shortCount = room.beds.filter(b => b.shortStay).length;
  const reserved = room.beds.filter(b => !b.tenant && b.booking).length;
  const vacant = room.beds.filter(b=>b.status==='available'&&!b.tenant&&!b.booking&&!b.shortStay).length;
  const unpaid = room.beds.filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid')).length;
  const isEmpty = occupied === 0 && reserved === 0 && shortCount===0;
  const notices = room.beds.filter(b => b.tenant && b.occupancy?.notice_end_date).length;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isSelected}
      className={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green ${
        isSelected ? 'border-tint/25 bg-tint/[0.07]' : 'border-transparent bg-white hover:bg-mist'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[16px] font-semibold tracking-tight text-ink">Room {room.room_number}{isAcRoom(room.id) && <span className="ml-2 rounded-md border border-border px-1.5 py-0.5 text-xs font-medium text-slate2">AC</span>}</span>
        <span className="flex items-center gap-2">
          {unpaid > 0 ? <StatusBadge status="unpaid" label={`${unpaid} unpaid`} />
            : reserved > 0 ? <StatusBadge status="warning" label={`${reserved} booked`} />
            : isEmpty ? <StatusBadge status="empty" label="Empty" /> : null}
          <ChevronRight className={`h-4 w-4 ${isSelected ? 'text-green' : 'text-slate2'}`} aria-hidden="true" />
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate2">
        <span>{isAcRoom(room.id) && <span className="font-medium text-ink">{fmt(AC_MONTHLY_RENT)}/bed · </span>}{occupied} monthly · {vacant} free{shortCount>0?' · '+shortCount+' short stay':''}{reserved > 0 ? ` · ${reserved} reserved` : ''}{notices > 0 && <span className="font-semibold text-amber"> · {notices} on notice</span>}</span>
        <span className="flex flex-wrap gap-1" aria-hidden="true">
          {room.beds.map(bed => (
            <span key={bed.id}
              className={`h-2.5 w-3.5 rounded-[3px] ${bed.occupancy?.notice_end_date ? 'bed-on-notice' : ''} ${(bed.tenant || bed.shortStay) && bed.booking ? 'has-next-booking' : ''} ${bed.shortStay?'bg-blue-500':bed.tenant ? (bed.rentPayment?.status==='unpaid'?'bg-due':'bed-paid') : bed.booking ? 'bed-booked' : 'border border-slate2/40 bg-white'}`} />
          ))}
        </span>
      </div>
    </button>
  );
}

// ─── Move bed form ────────────────────────────────────────────────────────────

export function MoveBedForm({ tenant, fromRoomId, rooms, onConfirm, onCancel, saving }) {
  const [destRoomId, setDestRoomId] = useState('');
  const [destBedId, setDestBedId] = useState('');

  const source = rooms.find(room => room.id === fromRoomId);
  const [propertyId, setPropertyId] = useState(source.property.id);
  const properties = [...new Map(rooms.map(room => [room.property.id, room.property])).values()];
  const free = bed => bed.status === 'available' && !bed.tenant && !bed.booking;
  const eligibleRooms = rooms.filter(room => room.property.id === propertyId && room.id !== fromRoomId && room.beds.some(free));
  const destRoom = eligibleRooms.find(room => room.id === destRoomId);
  const availableBeds = destRoom?.beds.filter(free) ?? [];
  const destination = availableBeds.find(bed => bed.id === destBedId);

  const selectCls = 'w-full appearance-none rounded-lg border border-border bg-white px-3 py-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink disabled:bg-mist disabled:text-slate2';

  return (
    <div className="entry-form today-deck border-t border-border px-4 py-4">
      <p className="font-display text-lg font-bold tracking-tight text-ink mb-3">
        Move {tenant.name} to a new bed
      </p>

      <label className="mb-3 block">
        <Label>Destination property</Label>
        <select className="mt-1 w-full px-3 text-sm" value={propertyId} disabled={saving}
          onChange={event => { setPropertyId(event.target.value); setDestRoomId(''); setDestBedId(''); }}>
          {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {eligibleRooms.length === 0 ? (
        <p className="text-sm text-slate2 mb-3">No free beds in other rooms here.{properties.length > 1 && " Choose another property."}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 mb-3 sm:grid-cols-2">
          <label className="block">
            <Label>Room</Label>
            <div className="relative mt-1">
              <select
                disabled={saving} value={destRoomId}
                onChange={e => { setDestRoomId(e.target.value); setDestBedId(''); }}
                className={selectCls}
              >
                <option value="">Select room</option>
                {eligibleRooms.map(r => {
                  const count = r.beds.filter(free).length;
                  return <option key={r.id} value={r.id}>Room {r.room_number} ({count} free)</option>;
                })}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate2" />
            </div>
          </label>
          <label className="block">
            <Label>Bed</Label>
            <div className="relative mt-1">
              <select
                value={destBedId}
                onChange={e => setDestBedId(e.target.value)}
                disabled={!destRoom || saving}
                className={selectCls}
              >
                <option value="">Select bed</option>
                {availableBeds.map(b => (
                  <option key={b.id} value={b.id}>Bed {b.bed_number}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate2" />
            </div>
          </label>
        </div>
      )}

      {destination && (
        <div role="status" className="mb-3 rounded-xl bg-white p-3 text-sm shadow-card">
          <p className="font-semibold text-ink">{destRoom.property.name} · Room {destRoom.room_number} · Bed {destination.bed_number}</p>
          <p className="mt-1 text-xs text-slate2">Rent, deposit and payment history stay unchanged. The old bed will be released.</p>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Btn variant="secondary" size="sm" disabled={saving} onClick={onCancel}>Cancel</Btn>
        <Btn
          variant="primary"
          size="sm"
          disabled={!destination || saving}
          onClick={() => onConfirm(destRoom, destination)}
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Confirm move
        </Btn>
      </div>
    </div>
  );
}

// ─── Book bed form ────────────────────────────────────────────────────────────

function BedRow({ organizationId, bed, roomNumber, roomId, rooms, upiId, onMarkPaid, onMarkUnpaid, onVacate, onCancelNotice, onMove, onViewTenant, onDeleteBed, onBook, onCancelBooking, onConvertBooking, onAssign }) {
  const occ = bed.occupancy;
  const tenant = bed.tenant;
  const booking = bed.booking;
  const rentPayment = bed.rentPayment;
  const isPaid = rentPayment ? rentPayment.status === 'paid' : occ?.payment_status === 'Paid';
  const today = dateInIndia();
  const month = today.slice(0, 7);
  const noticeBill = occ && noticeRenewal({
    occupancyId: rentPayment?.occupancy_id ?? occ.id,
    status: isPaid ? 'paid' : 'unpaid',
    isMoveInMonth: occ.start_date?.slice(0,7) === month,
    dueDay: rentPayment?.due_day ?? occ.rent_due_day,
    partialTotal: rentPayment?.partial_total,
    amountCollected: rentPayment?.amount_collected,
    installments: rentPayment?.installments, paidAt: rentPayment?.paid_at,
  }, {
    occupancyId: occ.id, noticeEndDate: occ.notice_end_date, extensionFrom: occ.extension_from,
    monthlyRent: occ.monthly_rent, joinDate: occ.start_date,
    extensionNoFood: occ.extension_no_food, extensionDailyRate: occ.extension_daily_rate,
    noticeDepositAction:occ.notice_deposit_action, depositStatus:occ.deposit_status, depositAmount:occ.deposit_amount,
  }, month);
  const extension = noticeBill?.kind === 'extension';
  const reviewExtension = noticeBill?.kind === 'review';

  const received = rentPayment?.status === 'paid' ? Number(rentPayment.amount_collected ?? rentPayment.amount) : null;
  const paymentDifference = received !== null ? Number(rentPayment.amount) - received : 0;
  const receivedThisMonth = received === null ? null : received + Number(rentPayment.partial_total || 0);
  const showSettledMoveIn = receivedThisMonth !== null && Number.isFinite(receivedThisMonth) && receivedThisMonth > 0
    && paymentDifference === 0 && !rentPayment.deduction_reason
    && Boolean(occ?.start_date && rentPayment.month === occ.start_date.slice(0, 7))
    && receivedThisMonth !== Number(occ.monthly_rent);
  const [vacating, setVacating] = useState(false);
  const [scheduleOnly, setScheduleOnly] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionTrigger = useRef(null);
  function closeActions() { setActionsOpen(false); requestAnimationFrame(() => actionTrigger.current?.focus({ preventScroll: true })); }
  function chooseAction(fn) { closeActions(); fn(); }
  const [vacateSaving, setVacateSaving] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveSaving, setMoveSaving] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [confirmDeleteBed, setConfirmDeleteBed] = useState(false);
  const [confirmCancelBooking, setConfirmCancelBooking] = useState(false);

  if (bed.shortStay) return <div className="flex items-start gap-3 px-4 py-3 text-sm">
    <span className="rounded-lg bg-blue-50 px-2 py-1 text-blue-700">{bed.bed_number}</span>
    <div><p className="font-semibold">{bed.shortStay.guest_name}</p><p className="text-xs text-slate2">Short stay · {bed.booking?'Booked '+bed.booking.expected_join_date:'Monthly vacancy'}</p>
    <p className="text-xs text-slate2">Expected checkout: {bed.shortStay.expected_checkout?.slice(0,10)} {bed.shortStay.expected_checkout?.slice(11,16)} IST</p>
    {bed.booking?<button type="button" className="min-h-11 font-semibold text-tint" onClick={()=>onConvertBooking({...bed.booking,room_id:roomId,bed_id:bed.id})}>Open monthly booking</button>:
      <div className="flex flex-wrap gap-3"><button type="button" className="min-h-11 font-semibold text-tint" onClick={onBook}>Book bed</button>
        {onAssign&&<button type="button" className="min-h-11 font-semibold text-tint" onClick={()=>onAssign(bed.id)}>Assign monthly tenant</button>}</div>}
    <p className="text-xs text-slate2">Relocate or confirm checkout before monthly check-in.</p></div></div>;
  if (!tenant) {
    // Booked bed
    if (booking) {
      if (confirmCancelBooking) {
        return (
          <ConfirmInline
            message={<>Cancel booking for <span className="font-semibold">{booking.name}</span>?</>}
            confirmLabel="Cancel Booking"
            onCancel={() => setConfirmCancelBooking(false)}
            onConfirm={async () => { await onCancelBooking(booking.id, bed.id); }}
          />
        );
      }
      return (
        <div className="px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber/10 text-xs font-semibold tabular-nums text-amber shrink-0">
              {bed.bed_number}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{booking.name}</p>
              <p className="text-xs text-slate2 truncate">
                {booking.hold_until?'On hold':'Booked'} · {booking.advance_amount > 0 ? `Advance ${fmt(booking.advance_amount)}` : 'No advance'}
                {booking.expected_join_date ? ` · Joining ${formatJoinDate(booking.expected_join_date)}` : ''}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-amber/10 px-2 py-0.5 text-[10px] font-semibold text-amber">Booked</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 pl-11">
            <button
              type="button"
              onClick={() => onConvertBooking({ ...booking, room_id: roomId, bed_id: bed.id, roomNumber, bedNumber: bed.bed_number })}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-success bg-success/10 hover:bg-success/20 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Open booking
            </button>
            <BookingWhatsApp booking={booking}/>
            <button
              type="button"
              onClick={() => setConfirmCancelBooking(true)}
              className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-coral hover:bg-coral/10 transition-colors"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>
        </div>
      );
    }

    // Available bed
    if (confirmDeleteBed) {
      return (
        <ConfirmInline
          message={<>Delete Bed <span className="font-semibold">{bed.bed_number}</span>?</>}
          confirmLabel="Delete"
          onCancel={() => setConfirmDeleteBed(false)}
          onConfirm={async () => { await onDeleteBed(bed.id); }}
        />
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-mist text-xs font-semibold tabular-nums text-slate2 shrink-0">
          {bed.bed_number}
        </div>
        <span className="text-sm text-slate2 flex-1">Available</span>
        {onAssign && (
          <button
            type="button"
            onClick={() => onAssign(bed.id)}
            className="flex min-h-11 items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-ink hover:bg-mist transition-colors"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Assign
          </button>
        )}
        <button
          type="button"
          onClick={() => onBook()}
          className="flex min-h-11 items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-amber hover:bg-amber/10 transition-colors"
        >
          <Bookmark className="h-3.5 w-3.5" />
          Book
        </button>
        <StatusBadge status="free" />
        {onDeleteBed && (
          <button
            type="button"
            onClick={() => setConfirmDeleteBed(true)}
            className="ml-1 p-1.5 rounded-lg text-slate2/60 hover:text-coral hover:bg-coral/10 active:text-coral active:bg-coral/10 transition-colors"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="px-4 py-3">
      {/* Top row: bed number + name + payment toggle */}
      <div className="flex items-center gap-3">
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold tabular-nums shrink-0 ${
          isPaid ? 'bg-success/10 text-success' : 'bg-coral/10 text-coral'
        }`}>
          {bed.bed_number}
        </div>

        <div className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => onViewTenant?.(tenant.id)}
            className="text-sm font-semibold text-ink truncate hover:underline text-left w-full block"
          >
            {tenant.name}
          </button>
          <p className="text-xs text-slate2 tabular-nums truncate">
            {fmt(occ.monthly_rent)}/mo · since {occ.start_date}
          </p>
          {!showSettledMoveIn && !(occ.notice_end_date&&import.meta.env.VITE_STAYB_EARLY_RECEIPTS==='true') && (Number(rentPayment?.partial_total)>0 ? <p className="mt-1 text-xs text-leaf">{fmt(Number(rentPayment.partial_total))} paid earlier{!isPaid && ' · ' + fmt(Number(rentPayment.amount)) + ' still due'}</p> : rentPayment && Number(rentPayment.amount) !== Number(occ.monthly_rent) ? (
            <p className="mt-1 text-xs font-medium text-due-ink">{fmt(rentPayment.amount)} billed this month</p>
          ) : !isPaid && rentPayment && <p className="mt-1 text-xs font-medium text-slate2">{fmt(rentPayment.amount)} due this month</p>)}
          {received !== null && (
            <p className="mt-1 text-xs tabular-nums text-slate2">
              <span className="font-medium text-green-hover">{fmt(receivedThisMonth)} {showSettledMoveIn ? 'move-in payment received' : 'received for ' + formatRentMonth(rentPayment.month)}</span>
              {paymentDifference > 0 && (
                <> · {fmt(paymentDifference)} {rentPayment.deduction_reason ? 'adjusted' : 'below billed rent'}</>
              )}
            </p>
          )}
          {occ.notice_end_date && (
            <span className="mt-0.5 inline-block text-[10px] font-semibold text-violet-800 bg-violet-50 rounded px-1.5 py-0.5">Vacating {formatJoinDate(occ.notice_end_date)}</span>
          )}
        </div>

        <span className={`shrink-0 text-xs font-semibold ${isPaid ? 'text-green-hover' : 'text-coral'}`}>{isPaid ? 'Paid' : extension || reviewExtension ? 'On notice' : 'Unpaid'}</span>
      </div>
      {occ.notice_end_date && !booking && onAssign && <button type="button" className="mt-2 min-h-11 rounded-xl bg-blue-50 px-3 text-sm font-semibold text-tint" onClick={()=>onAssign(bed.id)}>Book this bed</button>}
      {booking && <div className="mt-2 rounded-xl bg-blue-50 px-3 py-2 text-xs text-ink">
        <strong>Next booking · {booking.name}</strong>
        <p>Joining {formatJoinDate(booking.expected_join_date)} · Advance {fmt(booking.advance_amount || 0)}</p>
        <div className="flex gap-4">
          <button type="button" className="min-h-11 font-semibold text-tint" onClick={()=>onConvertBooking({...booking,room_id:roomId,bed_id:bed.id,roomNumber,bedNumber:bed.bed_number})}>Open booking</button>
          <button type="button" className="min-h-11 font-semibold text-coral" onClick={()=>setConfirmCancelBooking(true)}>Cancel booking</button>
        </div>
        {confirmCancelBooking && <ConfirmInline message={`Cancel the future booking for ${booking.name}?`} onCancel={()=>setConfirmCancelBooking(false)}
          confirmLabel="Cancel booking" onConfirm={async()=>{await onCancelBooking(booking.id,bed.id);setConfirmCancelBooking(false);}}/>}
      </div>}
      <div className="mt-3 flex items-center gap-2">
        {onMarkPaid&&!isPaid && tenant.phone && !occ.notice_end_date && <WhatsAppLink organizationId={organizationId} name={tenant.name} phone={tenant.phone} roomNumber={roomNumber} bedNumber={bed.bed_number}
          rent={rentPayment?.amount ?? roomRentFinancials(occ, tenant.bookingAdvance).balance} label="WhatsApp" partialTotal={rentPayment?.partial_total} upiId={upiId} advance={occ.start_date?.startsWith(dateInIndia().slice(0, 7)) ? tenant.bookingAdvance : 0} className="min-h-11 min-w-0 flex-1 !px-2" />}
        {onMarkPaid&&extension && rentPayment && import.meta.env.VITE_STAYB_EARLY_RECEIPTS!=='true' && <WhatsAppLink organizationId={organizationId} name={tenant.name} phone={tenant.phone} roomNumber={roomNumber} bedNumber={bed.bed_number}
          rent={noticeBill.quote.due} extension={extensionMessageContext(noticeBill,{extensionFrom:occ.extension_from,noticeEndDate:occ.notice_end_date,extensionDailyRate:occ.extension_daily_rate})} upiId={upiId} className="min-h-11 min-w-11 shrink-0" />}
        {extension || reviewExtension ? <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-ink">{import.meta.env.VITE_STAYB_EARLY_RECEIPTS==='true'?'Review extension balance in Finance':extension ? 'Extension · '+fmt(noticeBill.quote.due) : 'Review extension before collecting'}</p>
          {!reviewExtension && import.meta.env.VITE_STAYB_EARLY_RECEIPTS!=='true' && <Btn variant="ghost" size="sm" className="min-h-11"
            onClick={() => { setScheduleOnly(occ.notice_end_date > today); setVacating(true); }}>
            {occ.notice_end_date > today ? 'Edit notice' : 'Review checkout'}
          </Btn>}
        </div> : !isPaid && onMarkPaid ? <Btn variant="primary" size="sm" className="min-h-11 min-w-0 flex-1 text-center leading-tight !px-2" onClick={() => {
          const fin = roomRentFinancials(occ, tenant.bookingAdvance);
          onMarkPaid({ tenantId: tenant.id, name: tenant.name, roomNumber, bedNumber: bed.bed_number, monthlyRent: fin.breakdown.rent, bookingAdvance: fin.bookingAdvance, moveInCollection: fin.totalCharges, balance: fin.balance });
        }}>Record payment</Btn> : !isPaid||showSettledMoveIn ? null : <div className="flex-1 text-xs text-slate2">Payment recorded</div>}
        <button ref={actionTrigger} type="button" aria-label={`More actions for ${tenant.name}`} aria-haspopup="dialog" aria-expanded={actionsOpen} onClick={() => setActionsOpen(true)} className={`${showSettledMoveIn ? 'ml-auto ' : ''}flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-slate2 hover:bg-mist`}><MoreHorizontal className="h-5 w-5" /></button>
      </div>
      <ActionSheet title={tenant.name} subtitle={`Room ${roomNumber} · Bed ${bed.bed_number}`} open={actionsOpen} onClose={closeActions}>
        <MenuAction icon={UserRound} onClick={() => chooseAction(() => onViewTenant?.(tenant.id))}>View tenant</MenuAction>
        <MenuAction icon={ArrowRightLeft} onClick={() => chooseAction(() => setMoving(true))}>Move to another bed</MenuAction>
        <MenuAction icon={CalendarDays} onClick={() => chooseAction(() => { setScheduleOnly(true); setVacating(true); })}>
          {occ.notice_end_date ? 'Edit vacate notice' : 'Schedule vacate'}
        </MenuAction>
        <div className="mt-2 border-t border-border pt-2">
          {onMarkUnpaid&&isPaid && <MenuAction icon={Undo2} danger onClick={() => chooseAction(() => setConfirmUndo(true))}>Reverse payment</MenuAction>}
          <MenuAction icon={DoorOpen} danger onClick={() => chooseAction(() => { setScheduleOnly(false); setVacating(true); })}>Vacate</MenuAction>
        </div>
      </ActionSheet>
      {confirmUndo && <div className="mt-2"><ConfirmInline message="Reverse this payment?" confirmLabel="Reverse payment" onCancel={() => setConfirmUndo(false)} onConfirm={async () => { await onMarkUnpaid(tenant.id); setConfirmUndo(false); }} /></div>}

      {moving && (
        <MoveBedForm
          tenant={tenant}
          fromRoomId={roomId}
          rooms={rooms}
          saving={moveSaving}
          onCancel={() => setMoving(false)}
          onConfirm={async (targetRoom, targetBed) => {
            setMoveSaving(true);
            try {
              if (await onMove(bed, targetRoom, targetBed)) setMoving(false);
            } finally {
              setMoveSaving(false);
            }
          }}
        />
      )}

      {vacating && (
        <VacateModal booking={booking}
          tenant={{
            id: tenant.id,
            name: tenant.name,
            phone: tenant.phone,
            roomNumber,
            bedNumber: bed.bed_number,
            depositAmount: Number(occ.deposit_amount ?? 0),
            depositStatus: occ.deposit_status ?? 'none',
            noticeEndDate: occ.notice_end_date, noticeDepositAction:occ.notice_deposit_action,
            joinDate: occ.start_date, occupancyId:occ.id, monthlyRent:Number(occ.monthly_rent), rentDueDay:occ.rent_due_day,
            extensionFrom:occ.extension_from, extensionNoFood:occ.extension_no_food, extensionDailyRate:occ.extension_daily_rate ?? null,
          }}
          saving={vacateSaving}
          scheduleOnly={scheduleOnly}
          initialDate={occ.notice_end_date || dateInIndia()}
          onCancel={() => setVacating(false)}
          onConfirm={async opts => {
            setVacateSaving(true);
            try {
              const saved = await onVacate(tenant.id, { ...opts, scheduleOnly });
              if (saved) setVacating(false);
            } finally {
              setVacateSaving(false);
            }
          }}
        />
      )}
    </div>
  );
}

// ─── Room detail panel ────────────────────────────────────────────────────────

function RoomDetail({ canCollect=true,canAdjust=true,canManageSetup=true, bedFocus, room, rooms, selectedPropertyId, organizationId, upiId, onAssign, onAssignBed, onRoomUpdate, onViewTenant, onDeleteRoom, onConvertBooking, onBookingsChange }) {
  const focusedRow = useRef(null);
  useEffect(() => {
    const row = focusedRow.current;
    if (!row || !bedFocus) return;
    let pulse;
    const frame = requestAnimationFrame(() => {
      row.focus({ preventScroll: true });
      const mobile = window.matchMedia('(max-width: 639px)').matches;
      const bounds = row.getBoundingClientRect();
      if (mobile || bounds.top < 84 || bounds.bottom > window.innerHeight - 12) {
        row.scrollIntoView({ block: mobile ? 'center' : 'nearest', behavior: 'instant' });
      }
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      pulse = row.animate?.(
        reduced ? [{backgroundColor:'#e6f5ec'}, {backgroundColor:'#e6f5ec'}] :
          [{backgroundColor:'transparent'}, {backgroundColor:'#dcf4e6'}, {backgroundColor:'transparent'}],
        {duration: reduced ? 1400 : 650, iterations: reduced ? 1 : 3, easing:'ease-in-out'}
      );
    });
    return () => { cancelAnimationFrame(frame); pulse?.cancel(); };
  }, [bedFocus]);

  const toast = useToast();
  const occupied = room.beds.filter(b => b.tenant).length;
  const shortCount = room.beds.filter(b => b.shortStay).length;
  const reserved = room.beds.filter(b => !b.tenant && b.booking).length;
  const capacity = room.beds.length;
  const vacant = room.beds.filter(b=>b.status==='available'&&!b.tenant&&!b.booking&&!b.shortStay).length;
  const unpaid = room.beds.filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid')).length;
  const revenue = room.beds.reduce((s, b) => s + Number(b.occupancy?.monthly_rent || 0), 0);
  const pendingAmt = room.beds
    .filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid'))
    .reduce((s, b) => {
      const fin = roomRentFinancials(b.occupancy, b.tenant?.bookingAdvance);
      return s + Number(b.rentPayment?.amount ?? fin.balance);
    }, 0);
  const [collectingBed, setCollectingBed] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingRoomNumber, setEditingRoomNumber] = useState(false);
  const [roomNumberDraft, setRoomNumberDraft] = useState(room.room_number);
  const [savingRoomNumber, setSavingRoomNumber] = useState(false);
  async function handleSaveRoomNumber() {
    const val = roomNumberDraft.trim();
    if (!val || val === room.room_number) { setEditingRoomNumber(false); return; }
    setSavingRoomNumber(true);
    try {
      await updateRoomNumber(room.id, val);
      toast.success(`Room renamed to ${val}`);
      onRoomUpdate();
      setEditingRoomNumber(false);
    } catch (e) { toast.error(e.message); }
    finally { setSavingRoomNumber(false); }
  }

  const hasAvailable = room.beds.some(b => !b.tenant && !b.booking && b.status === 'available');

  async function handleMarkPaid(bedInfo) {
    try {
      const record = await fetchCurrentMonthPaymentRecord(selectedPropertyId, bedInfo.tenantId);
      if (!record || record.status === 'paid') throw new Error('Rent record unavailable or already paid. Refresh rooms.');
      setCollectingBed({ ...bedInfo, id: record.id, status: record.status, amount: Number(record.amount) });
    } catch (e) { toast.error(e.message); }
  }

  async function handleConfirmPaid(amountCollected, deductionReason, receiptDate, receipt) {
    const { tenantId, name, id } = collectingBed;
    const result = await markRecordPaid(id, collectingBed.amount, amountCollected, deductionReason, receiptDate, receipt);
    if (receipt.partial) {
      setCollectingBed(null);
      toast.success('Payment saved. ' + fmt(result.amount) + ' still due.');
      onRoomUpdate();
      return;
    }
    logActivity(selectedPropertyId, organizationId, 'payment_paid', `${name} marked paid — Room ${room.room_number}`);
    setCollectingBed(null);
    toast.success(`${name} marked paid`);
    onRoomUpdate();
  }

  async function handleMarkUnpaid(tenantId) {
    const bed = room.beds.find(b => b.tenant?.id === tenantId);
    try {
      const record = await fetchCurrentMonthPaymentRecord(selectedPropertyId, tenantId);
      if (!record || record.status !== 'paid') throw new Error('Payment record changed. Refresh rooms.');
      await markRecordUnpaid(record);

      logActivity(selectedPropertyId, organizationId, 'payment_unpaid', `${bed?.tenant?.name ?? 'Tenant'} marked unpaid — Room ${room.room_number}`);
      toast.info(`${bed?.tenant?.name ?? 'Tenant'} marked unpaid`);
      onRoomUpdate();
    } catch (e) { toast.error(e.message); }
  }

  async function handleDeleteBed(bedId) {
    try {
      await deleteBed(bedId);
      toast.success('Bed removed');
      onRoomUpdate();
    } catch (e) { toast.error(e.message); }
  }

  async function handleCancelBooking(bookingId, bedId) {
    try {
      await cancelBooking(bookingId, bedId);
      toast.info('Booking cancelled');
      await onRoomUpdate();
      onBookingsChange?.();
    } catch (e) { toast.error(e.message); }
  }

  async function handleVacate(tenantId, { endDate, depositAction, scheduleOnly = false, ...settlement } = {}) {
    const bed = room.beds.find(b => b.tenant?.id === tenantId);
    const name = bed?.tenant?.name ?? 'Tenant';
    const today = dateInIndia();
    const isAdvanceNotice = scheduleOnly;
    if (!endDate || (scheduleOnly ? endDate < today : endDate > today || (bed?.occupancy?.start_date && endDate < bed.occupancy.start_date))) {
      throw new Error('Choose a valid move-out date.');
    }
    if (isAdvanceNotice) {
      await giveVacateNotice(tenantId, { endDate, depositAction, ...settlement });
      logActivity(selectedPropertyId, organizationId, 'tenant_vacate_notice', `${name} gave notice to vacate Room ${room.room_number} Bed ${bed?.bed_number ?? ''} on ${endDate}`);
      toast.success(`Notice recorded — ${name} vacates on ${endDate}`);
    } else {
      await vacateTenant(tenantId, { endDate, depositAction, ...settlement });
      logActivity(selectedPropertyId, organizationId, 'tenant_vacated', `${name} vacated Room ${room.room_number} Bed ${bed?.bed_number ?? ''}`);
      toast.success(`${name} vacated`);
    }
    try {
      await onRoomUpdate(isAdvanceNotice ? undefined : 'vacate');
    } catch {
      toast.error('Saved. Reload Rooms to see the updated bed.');
    }
    return true;
  }

  async function handleCancelNotice(tenantId) {
    try { await cancelVacateNotice(tenantId); await onRoomUpdate(); toast.success('Vacate notice cancelled'); } catch (e) { toast.error(e.message); }
  }

  async function handleMove(bed, targetRoom, targetBed) {
    try {
      await moveTenant(bed.tenant.id, {
        stayId: bed.occupancy.id, fromBedId: bed.id, propertyId: targetRoom.property.id,
        roomId: targetRoom.id, bedId: targetBed.id,
      });
    } catch (error) {
      toast.error(error.message);
      return false;
    }
    const destination = targetRoom.property.name + ' · Room ' + targetRoom.room_number + ' · Bed ' + targetBed.bed_number;
    const message = bed.tenant.name + ' moved from ' + room.property.name + ' · Room ' + room.room_number + ' · Bed ' + bed.bed_number + ' → ' + destination;
    logActivity(selectedPropertyId, organizationId, 'tenant_moved', message);
    toast.success(bed.tenant.name + ' moved to ' + destination);
    await onRoomUpdate('transfer');
    return true;
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border today-deck p-4 sm:p-5">
        <div>
          <div className="flex items-center gap-2">
            {canManageSetup&&editingRoomNumber ? (
              <div className="flex items-center gap-1">
                <input
                  autoFocus
                  value={roomNumberDraft}
                  onChange={e => setRoomNumberDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveRoomNumber(); if (e.key === 'Escape') setEditingRoomNumber(false); }}
                  className="w-24 rounded-lg border border-border px-2 py-1 text-sm font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
                <IconBtn variant="ghost" onClick={handleSaveRoomNumber} disabled={savingRoomNumber}>
                  {savingRoomNumber ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5 text-leaf" />}
                </IconBtn>
                <IconBtn variant="ghost" onClick={() => setEditingRoomNumber(false)}><X className="h-3.5 w-3.5" /></IconBtn>
              </div>
            ) : (
              <div className="flex items-center gap-1 group">
                <h2 className="font-display text-[22px] font-bold tracking-tight text-ink">Room {room.room_number}{isAcRoom(room.id) ? " · AC" : ""}</h2>
                {canManageSetup&&<IconBtn variant="ghost" onClick={() => { setRoomNumberDraft(room.room_number); setEditingRoomNumber(true); }} title="Rename room">
                  <Pencil className="h-3.5 w-3.5 text-slate2" />
                </IconBtn>}
              </div>
            )}
          </div>
          <p className="mt-1 text-sm text-slate2">{room.property?.name} · {occupied} monthly · {vacant} free{shortCount>0?' · '+shortCount+' short stay':''}{reserved > 0 ? ` · ${reserved} reserved` : ''}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium tabular-nums">
            {isAcRoom(room.id) && <span className="rounded-md border border-border bg-white px-2 py-1">AC · {fmt(AC_MONTHLY_RENT)} / bed / month</span>}
            {revenue > 0 && <span className="rounded-md border border-border bg-white px-2 py-1">{fmt(revenue)} / month</span>}
            {unpaid > 0 && <span className="rounded-md bg-coral/10 px-2 py-1 text-coral">{fmt(pendingAmt)} unpaid</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {hasAvailable && (
            <Btn variant="primary" size="sm" onClick={() => onAssign(room)}>
              <Plus className="h-4 w-4" />
              Assign bed
            </Btn>
          )}
          {canManageSetup&&occupied === 0 && shortCount===0 && (
            confirmDelete ? (
              <ConfirmInline
                message={`Delete Room ${room.room_number}?`}
                confirmLabel={deleting ? 'Deleting…' : 'Delete'}
                onCancel={() => setConfirmDelete(false)}
                onConfirm={async () => {
                  setDeleting(true);
                  try {
                    await onDeleteRoom(room.id);
                    setConfirmDelete(false);
                  } catch (e) {
                    console.error(e);
                  } finally {
                    setDeleting(false);
                  }
                }}
              />
            ) : (
              <IconBtn variant="ghost" onClick={() => setConfirmDelete(true)} title="Delete room">
                <Trash2 className="h-4 w-4 text-coral" />
              </IconBtn>
            )
          )}
        </div>
      </div>

      <div className="divide-y divide-border">
        {room.beds.map(bed => (
          <div key={bed.id} ref={bedFocus?.id === bed.id ? focusedRow : null}
            tabIndex={-1} aria-label={`Bed ${bed.bed_number}`}
            className="sm:scroll-mt-24 sm:scroll-mb-6 focus:!outline-none focus:!ring-0">
          <BedRow
            organizationId={organizationId}
            bed={bed}
            roomNumber={room.room_number}
            roomId={room.id}
            rooms={rooms}
            upiId={upiId}
            onMarkPaid={canCollect?handleMarkPaid:undefined}
            onMarkUnpaid={canCollect&&canAdjust?handleMarkUnpaid:undefined}
            onVacate={handleVacate}
            onCancelNotice={handleCancelNotice}
            onMove={handleMove}
            onViewTenant={onViewTenant}
            onDeleteBed={canManageSetup?handleDeleteBed:undefined}
            onBook={()=>onAssignBed({bookingOnly:true,propertyId:room.property.id,roomId:room.id,bedId:bed.id})}
            onCancelBooking={handleCancelBooking}
            onConvertBooking={onConvertBooking}
            onAssign={!bed.booking && onAssignBed ? bedId => onAssignBed({ propertyId: room.property.id, roomId: room.id, bedId,
              ...(bed.tenant && bed.occupancy?.notice_end_date ? {bookingOnly:true,joinDate:[dateInIndia(),bed.occupancy.notice_end_date].sort()[1]} : {}) }) : undefined}
          />
          </div>
        ))}
      </div>

      {collectingBed && (
          <CollectModal
            record={{
              ...collectingBed,
              amount: collectingBed.amount,
              totalCharges: collectingBed.moveInCollection,
            }}
            onCorrectDue={async value => {
              const amount = await correctUnpaidRecordDue(collectingBed, value);
              setCollectingBed(current => ({ ...current, amount }));
              return amount;
            }}
            chooseReceiptDate
            onConfirm={handleConfirmPaid}
            onCancel={() => setCollectingBed(null)}
          />
      )}
    </div>
  );
}

// ─── Add room sheet ───────────────────────────────────────────────────────────

function AddRoomSheet({ onSave, onCancel, rooms, properties, defaultPropertyId }) {
  const [propertyId, setPropertyId] = useState(defaultPropertyId);
  const [roomNumber, setRoomNumber] = useState('');
  const [beds, setBeds] = useState('2');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const inputCls = 'w-full rounded-lg border border-border bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink';

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = roomNumber.trim();
    if (!trimmed) { setErr('Room number is required.'); return; }
    if (!/^[a-zA-Z0-9\-]+$/.test(trimmed)) { setErr('Room number can only contain letters, numbers, and hyphens.'); return; }
    if (rooms.some(room => room.property.id === propertyId && room.room_number === trimmed)) { setErr(`Room ${trimmed} already exists.`); return; }
    const n = parseInt(beds, 10);
    if (!n || n < 1 || n > 20) { setErr('Beds must be 1–20.'); return; }
    setErr('');
    setSaving(true);
    try {
      await onSave({ propertyId, roomNumber: trimmed, beds: n });
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col justify-end sm:items-center sm:justify-center bg-ink/40 backdrop-blur-sm" onClick={e => e.target === e.currentTarget && onCancel()}>
      <div
        className="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl p-5 shadow-xl max-h-[90dvh] overflow-y-auto"
        style={{ paddingBottom: 'calc(max(env(safe-area-inset-bottom, 0px), 16px) + 1rem)' }}
      >
        <div className="-mx-5 -mt-5 mb-5">
          <FormHeading kind="room" action={
            <button type="button" onClick={onCancel} aria-label="Close room form" className="grid h-11 w-11 place-items-center rounded-xl text-slate2 hover:bg-white"><X size={18} /></button>
          }>Add room</FormHeading>
        </div>
        {err && <p className="mb-3 text-sm text-coral">{err}</p>}
        <form onSubmit={handleSubmit} className="entry-form flex flex-col gap-4">
          {properties.length > 1 && (
            <label className="block">
              <Label>Property</Label>
              <select className={`mt-1.5 ${inputCls}`} value={propertyId} onChange={event => setPropertyId(event.target.value)}>
                {properties.map(property => <option key={property.id} value={property.id}>{property.name}</option>)}
              </select>
            </label>
          )}
          <label className="block">
            <Label>Room number</Label>
            <input autoFocus value={roomNumber} onChange={e => setRoomNumber(e.target.value)} className={`mt-1.5 ${inputCls}`} placeholder="e.g. G1, 101, A2" />
          </label>
          <label className="block">
            <Label>Number of beds</Label>
            <input type="number" min="1" max="20" value={beds} onChange={e => setBeds(e.target.value)} className={`mt-1.5 ${inputCls}`} />
          </label>
          {Number.isInteger(Number(beds)) && beds > 0 && beds <= 20 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-mist p-3">
              <div className="min-w-0">
                <p className="break-words font-display font-semibold text-ink">{roomNumber.trim() ? 'Room ' + roomNumber.trim() : 'New room'}</p>
                <p className="text-xs text-slate2">{Number(beds)} {Number(beds) === 1 ? 'bed' : 'beds'}</p>
              </div>
              <div className="grid grid-cols-5 gap-1" aria-hidden="true">
                {Array.from({ length: Number(beds) }, (_, i) => <span key={i} className="h-3 w-4 rounded-[4px] border border-tint/50 bg-white" />)}
              </div>
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <Btn variant="ghost" className="flex-1 justify-center" onClick={onCancel} {...{ type: 'button' }}>Cancel</Btn>
            <Btn variant="primary" className="flex-1 justify-center" disabled={saving} {...{ type: 'submit' }}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add Room
            </Btn>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

// ─── Rooms page ───────────────────────────────────────────────────────────────

export default function RoomsPage({ canCollect=true,canAdjust=true,canManageSetup=true, selectedPropertyId, properties, onAssignBed, onViewTenant, onConvertBooking, roomsVersion, onBookingsChange, active, onOccupancyChange, roomOpenRequest, onRoomRequestHandled }) {
  const toast = useToast();
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [bedFocus, setBedFocus] = useState(null);
  const [requestedRoom, setRequestedRoom] = useState(null);
  const [error, setError] = useState('');
  const [addingRoom, setAddingRoom] = useState(false);
  const [propertyScope, setPropertyScope] = useState(roomOpenRequest?.propertyId ?? null);
  const [roomQuery, setRoomQuery] = useState('');
  const [roomFilter, setRoomFilter] = useState('all');
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)');
    const update = () => setIsMobile(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const search = roomQuery.trim().toLowerCase();
  const scopedProperty = properties.find(property => property.id === propertyScope);
  const scopedProperties = useMemo(() => scopedProperty ? [scopedProperty] : properties, [scopedProperty, properties]);
  const scopedRooms = useMemo(() => scopedProperty ? rooms.filter(room => room.property.id === scopedProperty.id) : rooms, [scopedProperty, rooms]);
  const visibleRooms = scopedRooms.filter(room =>
    (`${room.property.name} room ${room.room_number}`.toLowerCase().includes(search) || room.beds.some(bed => [bed.tenant,bed.booking].some(person=>person?.name?.toLowerCase().includes(search)))) &&
    (roomFilter === 'all' || (roomFilter === 'vacant' && room.beds.some(b => (b.shortStay&&!b.booking) || (!b.tenant && !b.booking && b.status === 'available'))) || (roomFilter === 'notice' && room.beds.some(b => b.tenant && b.occupancy?.notice_end_date)))
  );

  // Never render actions for a room excluded by the current search or filter.
  const selectedRoom = visibleRooms.find(room => room.id === requestedRoom?.id) ?? null;

  const roomSections = scopedProperties.map(property => {
    const matches = visibleRooms.filter(room => room.property.id === property.id);
    return matches.length > 0 && (
      <section key={property.id} className="space-y-1">
        <h2 className="px-3 pb-1 pt-3 text-[13px] font-semibold text-slate2">{property.name}</h2>
        {roomFilter === 'notice' ? matches.flatMap(room => room.beds
          .filter(bed => bed.tenant && bed.occupancy?.notice_end_date)
          .map(bed => (
            <button key={bed.id} type="button" aria-pressed={selectedRoom?.id === room.id && bedFocus?.id === bed.id}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-transparent bg-white px-3.5 py-2.5 text-left hover:bg-mist aria-pressed:border-tint/25 aria-pressed:bg-tint/[0.07] focus-visible:outline-tint"
              onClick={() => { setBedFocus({ id: bed.id }); setRequestedRoom(room); }}>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-ink">{bed.tenant.name?.trim() || 'Tenant name unavailable'}</p>
                <p className="mt-0.5 text-xs text-slate2">Room {room.room_number} · Bed {bed.bed_number} · <span className="text-departure">Vacating {new Date(bed.occupancy.notice_end_date + 'T12:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span></p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true" />
            </button>
          ))) : matches.map(room => (
            <RoomCard key={room.id} room={room} isSelected={selectedRoom?.id === room.id}
              onClick={() => { setBedFocus(null); setRequestedRoom(room); }} />
          ))}
      </section>
    );
  });

  const requestVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setError('');
    try {
      const groups = await Promise.all(properties.map(async property =>
        (await fetchRoomsWithOccupants(property.id)).map(room => ({ ...room, property }))
      ));
      if (version !== requestVersion.current) return;
      const data = groups.flat();
      setRooms(data);
      setRequestedRoom(current => {
        if (current) {
          const refreshed = data.find(room => room.id === current.id);
          if (refreshed) return refreshed;
          if (current.fromToday) return null;
        }
        return window.innerWidth < 640 ? null : data[0] ?? null;
      });
    } catch (error) {
      if (version === requestVersion.current) setError(error.message);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [properties]);

  useEffect(() => {
    void load();
    return () => { requestVersion.current += 1; };
  }, [load, roomsVersion]);

  useEffect(() => {
    if (active && window.innerWidth < 640) { setBedFocus(null); setRequestedRoom(null); }
  }, [active]);

  useEffect(() => {
    if (!active || !roomOpenRequest) return;
    setPropertyScope(roomOpenRequest.propertyId ?? null);
    setRoomFilter('all');
    setRoomQuery('');
    setBedFocus(null);
    setRequestedRoom(roomOpenRequest.id ? { id: roomOpenRequest.id, fromToday: true } : null);
    onRoomRequestHandled?.();
  }, [active, roomOpenRequest, onRoomRequestHandled]);

  async function refreshAfterRoomChange(reason) {
    await load();
    onOccupancyChange?.(reason);
  }

  const stats = useMemo(() => {
    const totalBeds = scopedProperties.reduce((sum, property) => {
      const recordedBeds = scopedRooms.filter(room => room.property.id === property.id)
        .reduce((count, room) => count + room.beds.length, 0);
      return sum + (property.total_beds || recordedBeds);
    }, 0);
    const occupied = scopedRooms.reduce((s, r) => s + r.beds.filter(b => b.tenant).length, 0);
    const { available, expected } = getAvailability(scopedRooms, dateInIndia());
    return { totalBeds, occupied, vacant: available.length, notices: expected.length, shortCount:scopedRooms.reduce((n,r)=>n+r.beds.filter(b=>b.shortStay).length,0), shortVacancies:scopedRooms.reduce((n,r)=>n+r.beds.filter(b=>b.shortStay&&!b.booking).length,0) };
  }, [scopedRooms, scopedProperties]);

  const allBookedBeds = useMemo(() => {
    const list = [];
    for (const r of scopedRooms) {
      for (const b of r.beds) {
          if (b.booking) {
          list.push({ room: r, bed: b, booking: b.booking });
        }
      }
    }
    return list;
  }, [scopedRooms]);

  function handleAssign(room) {
    const availableBed = room.beds.find(b => !b.tenant && !b.booking && b.status === 'available');
    onAssignBed({ propertyId: room.property.id, roomId: room.id, bedId: availableBed?.id ?? '' });
  }

  async function handleAddRoom({ propertyId, roomNumber, beds }) {
    try {
      await createRoom(propertyId, { roomNumber, beds });
      setAddingRoom(false);
      toast.success(`Room ${roomNumber} added`);
      await load();
    } catch (e) { toast.error(e.message); }
  }

  async function handleDeleteRoom(roomId) {
    try {
      await deleteRoom(roomId);
      setRequestedRoom(null);
      toast.success('Room deleted');
      await load();
    } catch (e) { toast.error(e.message); }
  }

  if (loading) return <PageLoader />;

  if (error && rooms.length === 0) {
    return (
      <div className="rounded-lg border border-coral/30 bg-coral/5 px-4 py-3 text-sm text-coral">
        {error}
      </div>
    );
  }

  const refreshError = error && (
    <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-coral/30 p-3 text-sm">
      <span>Could not refresh rooms. {error}</span>
      <Btn variant="secondary" size="sm" onClick={() => void load()}>Retry</Btn>
    </div>
  );

  const occupancy = Math.round((stats.occupied / (stats.totalBeds || 1)) * 100);
  const summaryStrip = (
    <div className="mb-3 space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-3 px-0.5 pt-1">
        <h1 className="font-display text-[34px] font-bold leading-[1.05] tracking-tight text-ink">Rooms</h1>
        {canManageSetup&&<Btn variant="primary" onClick={() => setAddingRoom(true)}>
          <Plus className="h-4 w-4" /> Add room
        </Btn>}
      </header>
      <section aria-label="Room availability" className="today-deck rounded-[22px] p-4 sm:p-5">
        {properties.length > 1 && <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
          <span className="text-xs font-semibold text-slate2">{scopedProperty?.name ?? 'All properties'}</span>
          {scopedProperty && <button type="button" className="min-h-11 text-xs font-semibold text-tint"
            onClick={() => { setPropertyScope(null); setRoomFilter('all'); setRoomQuery(''); setRequestedRoom(null); setBedFocus(null); }}>Show all properties</button>}
        </div>}
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">{stats.vacant+stats.shortVacancies}</span>
          <span className="font-medium text-slate2">{stats.vacant+stats.shortVacancies===1?'bed':'beds'} available for monthly</span>
        </div>
        <p className="mt-2 text-[13px] text-slate2">
          <strong className="font-semibold text-ink">{occupancy}% monthly occupancy</strong><span> · {stats.vacant} vacant</span>{stats.shortVacancies>0&&<span> · {stats.shortVacancies} short stays available</span>}
          {' · '}{stats.totalBeds} {stats.totalBeds === 1 ? 'bed' : 'beds'} across {scopedRooms.length} {scopedRooms.length === 1 ? 'room' : 'rooms'}
        </p>
        <div aria-hidden="true" className="mt-4 grid h-3 grid-cols-[repeat(24,minmax(0,1fr))] gap-[3px]">
          {Array.from({ length: 24 }, (_, i) => (
            <span key={i} className="overflow-hidden rounded-[3px] bg-ink/[0.07]">
              <span className="block h-full bg-paid" style={{ width: Math.min(100, Math.max(0, occupancy * 24 - i * 100)) + '%' }} />
            </span>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-slate2">
          {[[ 'Monthly', stats.occupied, 'bg-paid' ],...(stats.shortCount?[['Short stay',stats.shortCount,'bg-blue-500']]:[]), [ 'On notice', stats.notices, 'bg-due' ], [ 'Booked', allBookedBeds.length, 'border border-dashed border-booked' ]].map(([label, count, color]) => (
            <span key={label} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2 w-3 rounded-[2px] ${color}`} />
              {label} <strong className="font-semibold tabular-nums text-ink">{count}</strong>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
  const bookedBedsSection = allBookedBeds.length > 0 && (
    <details className="group mb-3 rounded-[18px] border border-border bg-white px-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <Bookmark size={16} className="text-booked" aria-hidden="true" />
        Booked beds ({allBookedBeds.length})
        <ChevronDown size={16} className="ml-auto shrink-0 text-slate2 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {allBookedBeds.map(({ room, bed, booking }) => {
        const place = `${room.property.name} · Room ${room.room_number} · Bed ${bed.bed_number}`;
        const date = booking.expected_join_date;
        const readiness = booking.hold_until || booking.payment_submission ? 'Verify advance first' : checkInStatus(bed, booking.id, date, dateInIndia());
        const advance = Number(booking.advance_amount || 0);
        const open = (convert = false) => onConvertBooking({
          ...booking, property_id: room.property.id, room_id: room.id, bed_id: bed.id, convert,
        });
        const message = [
          `Hi ${booking.name}, your booking is confirmed!`, place,
          date && `Joining on ${formatJoinDate(date)}`,
          advance > 0 && `Advance received ₹${advance.toLocaleString('en-IN')}`,
          'Please reply with your arrival time. See you soon!',
        ].filter(Boolean).join('\n');
        return (
          <div key={booking.id} className="border-t border-border py-1">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => open()} className="min-w-0 flex-1 py-2 text-left">
                <span className="flex items-baseline justify-between gap-2 text-sm font-semibold text-ink">
                  <span className="truncate">{booking.name}</span>
                  <span className="shrink-0 text-xs font-medium text-slate2">{fmt(advance)}{date && ` · ${formatJoinDate(date)}`}</span>
                </span>
                <span className="block text-xs text-slate2">{place}</span>
              </button>
              <button type="button" className="min-h-11 min-w-11 text-sm font-semibold text-tint"
                aria-label={`View ${booking.name} in ${place}`} onClick={() => {
                  if (!visibleRooms.some(item => item.id === room.id)) {
                    setRoomFilter('all');
                    setRoomQuery('');
                  }
                  setRequestedRoom(room);
                  setBedFocus({ id: bed.id });
                }}>View</button>
            </div>
            <details>
              <summary className="cursor-pointer pb-2 text-xs font-semibold text-tint">Booking actions</summary>
              <div className="flex flex-wrap items-center gap-x-4 text-sm">
                <button type="button" className="min-h-11 font-semibold" onClick={() => open()}>Edit booking</button>
                {booking.payment_submission ? null : booking.organization_id === stayBOrg ? <BookingWhatsApp booking={booking}/> : booking.hold_until ? null :
                  <StayMessage phone={booking.phone} text={message}>WhatsApp confirmation</StayMessage>}
                <button type="button" disabled={readiness !== 'Ready to check in'} onClick={() => open(true)}
                  className="min-h-11 font-semibold text-tint disabled:text-slate2">
                  {readiness}{readiness === 'Upcoming' && date && ' · '+formatJoinDate(date)}
                </button>
              </div>
              {!error && booking.organization_id === stayBOrg && <TemporaryPlacementPreview bed={bed} room={room} rooms={rooms} today={dateInIndia()} />}
            </details>
          </div>
        );
      })}
    </details>
  );

  if (selectedRoom && isMobile) {
    return (
      <div className="flex flex-col" style={{ minHeight: 'calc(100dvh - 160px)' }}>
        <button
          type="button"
          onClick={() => { setBedFocus(null); setRequestedRoom(null); }}
          className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-slate2 hover:text-ink transition-colors self-start px-3 rounded-xl bg-white border border-border"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>All Rooms</span>
        </button>
        {refreshError}
        <Card className="flex-1 rounded-xl overflow-hidden">
          <RoomDetail canCollect={canCollect} canAdjust={canAdjust} canManageSetup={canManageSetup} bedFocus={bedFocus}
            key={selectedRoom.id}
            room={selectedRoom}
            rooms={rooms}
            selectedPropertyId={selectedRoom.property.id}
            organizationId={selectedRoom.property.organization_id}
            upiId={selectedRoom.property.upi_id}
            onAssign={handleAssign}
            onAssignBed={onAssignBed}
            onRoomUpdate={refreshAfterRoomChange}
            onDeleteRoom={handleDeleteRoom}
            onViewTenant={onViewTenant}
            onConvertBooking={booking => onConvertBooking({ ...booking, property_id: selectedRoom.property.id })}
            onBookingsChange={onBookingsChange}
          />
        </Card>
        {bedFocus && <div aria-hidden="true" className="h-[42dvh] shrink-0" />}
      </div>
    );
  }

  return (
    <div>
      {refreshError}
      {summaryStrip}
      {bookedBedsSection}
      <div className="mb-3 flex flex-col gap-3 md:flex-row">
        <div role="group" aria-label="Filter rooms" className="grid flex-1 grid-cols-3 rounded-[14px] bg-ink/[0.05] p-0.5">
          {[['all','All rooms'],['vacant','Vacant'],['notice','On notice']].map(([id,label]) => (
            <button key={id} type="button" aria-pressed={roomFilter === id} onClick={() => setRoomFilter(id)}
              className={`min-h-11 rounded-xl text-[13px] font-semibold transition-colors focus-visible:outline-tint ${roomFilter === id ? 'bg-white text-ink shadow-card' : 'text-slate2 hover:text-ink'}`}>
              {label}
            </button>
          ))}
        </div>
        {scopedRooms.length > 0 && (
          <label className="flex items-center gap-2 rounded-[14px] border border-border bg-white px-3 focus-within:border-tint md:w-2/5">
            <Search className="h-4 w-4 text-slate2" aria-hidden="true" />
            <input type="search" aria-label="Find a room or tenant" placeholder="Find a room or tenant"
            value={roomQuery} onChange={event => setRoomQuery(event.target.value)}
            className="min-h-11 w-full bg-transparent text-sm outline-none" />
        </label>
        )}
      </div>
      <div className="hidden sm:grid sm:grid-cols-[minmax(220px,1fr)_minmax(0,1.85fr)] items-start gap-4">
        <div className="flex max-h-[65vh] min-w-0 flex-col gap-1 overflow-y-auto rounded-[18px] bg-white p-2 shadow-card">
          {scopedRooms.length === 0 ? (
            <Card>
              <div className="flex flex-col items-center gap-3 py-8 px-4 text-center">
                <BedDouble className="h-10 w-10 text-slate2/40" />
                <div>
                  <p className="font-semibold text-ink">No rooms yet</p>
                  <p className="text-sm text-slate2 mt-1">Add your first room to start assigning beds to tenants.</p>
                </div>
                {canManageSetup&&<button type="button" onClick={() => setAddingRoom(true)} className="flex items-center gap-2 rounded-xl bg-green text-white px-4 py-2.5 text-sm font-bold hover:bg-green-hover transition-colors">
                  <Plus className="h-4 w-4" /> Add First Room
                </button>}
              </div>
            </Card>
          ) : visibleRooms.length === 0 ? <p className="p-3 text-sm text-slate2">No matching rooms</p> : roomSections}
        </div>

        <Card className="min-w-0 overflow-hidden flex flex-col">
          {selectedRoom ? (
            <RoomDetail canCollect={canCollect} canAdjust={canAdjust} canManageSetup={canManageSetup} bedFocus={bedFocus}
              key={selectedRoom.id}
              room={selectedRoom}
              rooms={rooms}
              selectedPropertyId={selectedRoom.property.id}
              organizationId={selectedRoom.property.organization_id}
              upiId={selectedRoom.property.upi_id}
              onAssign={handleAssign}
              onAssignBed={onAssignBed}
              onRoomUpdate={refreshAfterRoomChange}
              onDeleteRoom={handleDeleteRoom}
              onViewTenant={onViewTenant}
              onConvertBooking={booking => onConvertBooking({ ...booking, property_id: selectedRoom.property.id })}
              onBookingsChange={onBookingsChange}
            />
          ) : (
            <EmptyState
              icon={BedDouble}
              title={visibleRooms.length ? "Select a room" : "No rooms to display"}
              body={visibleRooms.length ? "Choose a room from the list to view bed details." : "Check your search and filters."}
            />
          )}
        </Card>
      </div>

      <div className="sm:hidden flex flex-col gap-2">
        {scopedRooms.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center gap-3 py-10 px-4 text-center">
              <BedDouble className="h-10 w-10 text-slate2/40" />
              <div>
                <p className="font-semibold text-ink">No rooms yet</p>
                <p className="text-sm text-slate2 mt-1">Set up your rooms and beds to start managing tenants.</p>
              </div>
              {canManageSetup&&<button type="button" onClick={() => setAddingRoom(true)} className="flex items-center gap-2 rounded-xl bg-green text-white px-4 py-2.5 text-sm font-bold hover:bg-green-hover transition-colors">
                <Plus className="h-4 w-4" /> Add First Room
              </button>}
            </div>
          </Card>
        ) : visibleRooms.length === 0 ? <p className="p-3 text-sm text-slate2">No matching rooms</p> : roomSections}
      </div>

      {canManageSetup&&addingRoom && (
        <AddRoomSheet
          onSave={handleAddRoom}
          onCancel={() => setAddingRoom(false)}
          rooms={rooms}
          properties={properties}
          defaultPropertyId={selectedRoom?.property.id ?? selectedPropertyId}
        />
      )}
    </div>
  );
}
