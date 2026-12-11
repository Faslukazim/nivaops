import { isAcRoom, AC_MONTHLY_RENT } from './utils/roomPricing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ActionSheet from './components/ActionSheet';
import { useToast } from './lib/toast.jsx';
import { ArrowLeft, MoreHorizontal, BedDouble, Bookmark, Check, ChevronDown, ChevronRight, Loader2, Search, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { fetchRoomsWithOccupants, createRoom, deleteRoom, deleteBed, updateRoomNumber } from './services/propertyService';
import { vacateTenant, giveVacateNotice, cancelVacateNotice, moveTenant, updateTenant } from './services/tenantService';
import { createBooking, cancelBooking, convertBooking } from './services/bookingService';
import { fetchCurrentMonthPaymentRecord, markRecordPaid, markRecordUnpaid, syncOccupancyPaymentStatus } from './services/paymentService';
import { logActivity } from './services/activityService';
import { calculateMoveInFinancials } from './utils/financialEngine';
import { getAvailability } from './utils/availability';
import { supabase } from './lib/supabase';
import { dateInIndia } from './utils/receiptDate';
import {
  fmt, Label, Card, SectionHeader, Btn, IconBtn,
  StatusBadge, WhatsAppLink,
  PageLoader, StatStrip, ConfirmInline, EmptyState, CollectModal, VacateModal,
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

function AvailabilityPanel({ rooms, onOpenRoom }) {
  const today = dateInIndia();
  const [moveInDate, setMoveInDate] = useState('');
  const { available, expected } = getAvailability(rooms, today, moveInDate);
  const allExpected = getAvailability(rooms, today).expected;
  const awaitingCheckout = allExpected.filter(item => item.pending).length;
  const fmtDate = value => new Date(value + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const bedRow = ({ room, bed, checkout, expectedFrom, pending }) => (
    <button type="button" key={bed.id} onClick={() => onOpenRoom(room)} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-left hover:bg-mist">
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink">{room.property.name} · Room {room.room_number} · Bed {bed.bed_number}</span>
        {checkout && <span className="block text-xs text-slate2 mt-0.5">Checkout: {fmtDate(checkout)} · {bed.tenant?.name}</span>}
      </span>
      <span className="text-right"><span className={`block text-xs font-semibold ${checkout ? 'text-amber' : 'text-leaf'}`}>{!checkout ? 'Available now' : pending ? 'Checkout pending' : `Expected from ${fmtDate(expectedFrom)}`}</span>
        <span className="block text-[11px] text-slate2">{room.capacity || room.beds.length}-sharing{checkout ? ' · Not guaranteed' : ''}</span></span>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate2" aria-hidden="true" />
    </button>
  );
  return <Card className="mb-4 overflow-hidden">
    <div className="p-4 space-y-3">
      <div><h2 className="text-base font-semibold text-ink">Bed availability</h2><p className="mt-1 text-xs text-slate2">Check both properties before replying to an enquiry.</p></div>
      <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-mist p-3"><p className="text-xs text-slate2">Available now</p><p className="text-xl font-semibold text-leaf">{available.length}</p></div><div className="rounded-xl bg-mist p-3"><p className="text-xs text-slate2">{moveInDate ? 'Expected by move-in' : 'On vacate notice'}</p><p className="text-xl font-semibold text-amber">{expected.length}</p></div></div>
      <label className="block text-xs font-semibold text-slate2">Enquiry move-in date (optional)<input type="date" min={today} value={moveInDate} onChange={event => setMoveInDate(event.target.value)} className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-ink" /></label>
      {moveInDate && <Btn size="sm" variant="ghost" onClick={() => setMoveInDate('')}>Show all dates</Btn>}
      <p className="text-xs text-slate2">Expected availability starts the day after planned checkout. Confirm checkout before promising a bed. {awaitingCheckout > 0 && `${awaitingCheckout} notice(s) need checkout confirmation.`}</p>
    </div>
    {available.length > 0 && <div className="border-t border-border"><p className="bg-mist px-3 py-2 text-xs font-semibold text-slate2">Available now ({available.length})</p><div className="max-h-72 overflow-y-auto divide-y divide-border">{available.map(bedRow)}</div></div>}
    <div className="border-t border-border"><p className="bg-mist px-3 py-2 text-xs font-semibold text-slate2">Upcoming vacancies ({expected.length})</p><div className="max-h-96 overflow-y-auto divide-y divide-border">{expected.length ? expected.map(bedRow) : <p className="p-3 text-sm text-slate2">No matching vacate notices.</p>}</div></div>
  </Card>;
}

// ─── Room card ────────────────────────────────────────────────────────────────

function RoomCard({ room, isSelected, onClick }) {
  const occupied = room.beds.filter(b => b.tenant).length;
  const reserved = room.beds.filter(b => !b.tenant && b.booking).length;
  const vacant = room.beds.length - occupied - reserved;
  const unpaid = room.beds.filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid')).length;
  const isEmpty = occupied === 0 && reserved === 0;
  const notices = room.beds.filter(b => b.tenant && b.occupancy?.notice_end_date).length;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isSelected}
      className={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green ${
        isSelected ? 'border-green/40 bg-green/5' : 'border-border bg-white hover:bg-mist'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-ink">Room {room.room_number}{isAcRoom(room.id) && <span className="ml-2 rounded-md border border-border px-1.5 py-0.5 text-xs font-medium text-slate2">AC</span>}</span>
        <span className="flex items-center gap-2">
          {unpaid > 0 ? <StatusBadge status="unpaid" label={`${unpaid} unpaid`} />
            : reserved > 0 ? <StatusBadge status="warning" label={`${reserved} booked`} />
            : isEmpty ? <StatusBadge status="empty" label="Empty" /> : null}
          <ChevronRight className={`h-4 w-4 ${isSelected ? 'text-green' : 'text-slate2'}`} aria-hidden="true" />
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate2">
        <span>{isAcRoom(room.id) && <span className="font-medium text-ink">{fmt(AC_MONTHLY_RENT)}/bed · </span>}{occupied} occupied · {vacant} vacant{reserved > 0 ? ` · ${reserved} reserved` : ''}{notices > 0 && <span className="font-semibold text-amber"> · {notices} on notice</span>}</span>
        <span className="flex flex-wrap gap-1" aria-hidden="true">
          {room.beds.map(bed => (
            <span key={bed.id} className={`h-2 w-2 rounded-full ${bed.occupancy?.notice_end_date ? 'bg-amber' : bed.tenant ? 'bg-green' : bed.booking ? 'bg-slate2' : 'bg-border'}`} />
          ))}
        </span>
      </div>
    </button>
  );
}

// ─── Move bed form ────────────────────────────────────────────────────────────

function MoveBedForm({ tenant, fromRoomId, rooms, onConfirm, onCancel, saving }) {
  const [destRoomId, setDestRoomId] = useState('');
  const [destBedId, setDestBedId] = useState('');

  const eligibleRooms = rooms.filter(r => r.id !== fromRoomId && r.beds.some(b => !b.tenant && !b.booking));
  const destRoom = rooms.find(r => r.id === destRoomId);
  const availableBeds = destRoom?.beds?.filter(b => !b.tenant && !b.booking) ?? [];

  const selectCls = 'w-full appearance-none rounded-lg border border-border bg-white px-3 py-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink disabled:bg-mist disabled:text-slate2';

  return (
    <div className="border-t border-border bg-mist px-4 py-3">
      <p className="text-xs font-semibold text-ink mb-3">
        Move {tenant.name} to a new bed
      </p>

      {eligibleRooms.length === 0 ? (
        <p className="text-sm text-slate2 mb-3">No available beds in other rooms.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 mb-3 sm:grid-cols-2">
          <label className="block">
            <Label>Room</Label>
            <div className="relative mt-1">
              <select
                value={destRoomId}
                onChange={e => { setDestRoomId(e.target.value); setDestBedId(''); }}
                className={selectCls}
              >
                <option value="">Select room</option>
                {eligibleRooms.map(r => {
                  const free = r.beds.filter(b => !b.tenant && !b.booking).length;
                  return <option key={r.id} value={r.id}>Room {r.room_number} ({free} free)</option>;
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
                disabled={!destRoomId}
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

      <div className="flex items-center gap-2">
        <Btn variant="secondary" size="sm" onClick={onCancel}>Cancel</Btn>
        <Btn
          variant="primary"
          size="sm"
          disabled={!destRoomId || !destBedId || saving}
          onClick={() => onConfirm(destRoomId, destBedId, destRoom?.room_number)}
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Confirm move
        </Btn>
      </div>
    </div>
  );
}

// ─── Book bed form ────────────────────────────────────────────────────────────

function BookBedForm({ bedNumber, onSave, onCancel }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [advance, setAdvance] = useState('');
  const [joinDate, setJoinDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const inputCls = 'w-full rounded-lg border border-border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink/20 focus:border-ink';

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) { setErr('Name is required.'); return; }
    setErr(''); setSaving(true);
    try {
      await onSave({ name: name.trim(), phone: phone.trim(), advanceAmount: Number(advance) || 0, expectedJoinDate: joinDate || null });
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  }

  return (
    <div className="border-t border-border bg-mist px-4 py-3">
      <p className="text-xs font-semibold text-ink mb-3">Book Bed {bedNumber}</p>
      {err && <p className="mb-2 text-xs text-coral">{err}</p>}
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <input autoFocus value={name} onChange={e => setName(e.target.value)} className={inputCls} placeholder="Visitor name *" />
        <input value={phone} onChange={e => setPhone(e.target.value)} className={inputCls} placeholder="Phone number" />
        <div className="grid grid-cols-2 gap-2">
          <input type="number" min="0" value={advance} onChange={e => setAdvance(e.target.value)} className={inputCls} placeholder="Advance paid (₹)" />
          <input type="date" value={joinDate} onChange={e => setJoinDate(e.target.value)} className={inputCls} />
        </div>
        <div className="flex gap-2 pt-1">
          <Btn variant="secondary" size="sm" onClick={onCancel} {...{ type: 'button' }}>Cancel</Btn>
          <Btn variant="primary" size="sm" disabled={saving} {...{ type: 'submit' }}>
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Confirm Booking
          </Btn>
        </div>
      </form>
    </div>
  );
}

// ─── Bed row ──────────────────────────────────────────────────────────────────

function BedRow({ organizationId, bed, roomNumber, roomId, rooms, upiId, onMarkPaid, onMarkUnpaid, onVacate, onCancelNotice, onMove, onViewTenant, onDeleteBed, onBook, onCancelBooking, onConvertBooking, onAssign }) {
  const occ = bed.occupancy;
  const tenant = bed.tenant;
  const booking = bed.booking;
  const rentPayment = bed.rentPayment;
  const isPaid = rentPayment ? rentPayment.status === 'paid' : occ?.payment_status === 'Paid';
  const received = rentPayment?.status === 'paid' ? Number(rentPayment.amount_collected ?? rentPayment.amount) : null;
  const paymentDifference = received !== null ? Number(rentPayment.amount) - received : 0;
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
  const [booking_, setBooking_] = useState(false);
  const [confirmCancelBooking, setConfirmCancelBooking] = useState(false);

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
                Booked · {booking.advance_amount > 0 ? `Advance ${fmt(booking.advance_amount)}` : 'No advance'}
                {booking.expected_join_date ? ` · Joining ${formatJoinDate(booking.expected_join_date)}` : ''}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-amber/10 px-2 py-0.5 text-[10px] font-semibold text-amber">Booked</span>
          </div>
          <div className="flex items-center gap-1.5 mt-1.5 pl-11">
            <button
              type="button"
              onClick={() => onConvertBooking({ ...booking, room_id: roomId, bed_id: bed.id, roomNumber, bedNumber: bed.bed_number })}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-success bg-success/10 hover:bg-success/20 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Convert to Tenant
            </button>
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
    if (booking_) {
      return <BookBedForm bedNumber={bed.bed_number} onSave={onBook} onCancel={() => setBooking_(false)} />;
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
          onClick={() => setBooking_(true)}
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
          {!isPaid && rentPayment && <p className="mt-1 text-xs font-medium text-slate2">{fmt(rentPayment.amount)} due this month</p>}
          {received !== null && (
            <p className="mt-1 text-xs tabular-nums text-slate2">
              <span className="font-medium text-green-hover">{fmt(received)} received for {formatRentMonth(rentPayment.month)}</span>
              {paymentDifference > 0 && (
                <> · {fmt(paymentDifference)} {rentPayment.deduction_reason ? 'adjusted' : 'below billed rent'}</>
              )}
            </p>
          )}
          {occ.notice_end_date && (
            <span className="mt-0.5 inline-block text-[10px] font-semibold text-amber bg-amber/10 rounded px-1.5 py-0.5">Vacating {formatJoinDate(occ.notice_end_date)}</span>
          )}
        </div>

        <span className={`shrink-0 text-xs font-semibold ${isPaid ? 'text-green-hover' : 'text-coral'}`}>{isPaid ? 'Paid' : 'Unpaid'}</span>
      </div>
      <div className="mt-3 flex items-center gap-2">
        {!isPaid && tenant.phone && !occ.notice_end_date && <WhatsAppLink organizationId={organizationId} name={tenant.name} phone={tenant.phone} roomNumber={roomNumber} bedNumber={bed.bed_number}
          rent={rentPayment?.amount ?? (roomRentFinancials(occ, tenant.bookingAdvance).balance || occ.monthly_rent)} label="WhatsApp" upiId={upiId} advance={occ.start_date?.startsWith(dateInIndia().slice(0, 7)) ? tenant.bookingAdvance : 0} className="min-h-11 min-w-0 flex-1 !px-2" />}
        {!isPaid ? <Btn variant="primary" size="sm" className="min-h-11 min-w-0 flex-1 text-center leading-tight !px-2" onClick={() => {
          const fin = roomRentFinancials(occ, tenant.bookingAdvance);
          onMarkPaid({ tenantId: tenant.id, name: tenant.name, roomNumber, bedNumber: bed.bed_number, monthlyRent: fin.breakdown.rent, bookingAdvance: fin.bookingAdvance, moveInCollection: fin.totalCharges, balance: fin.balance });
        }}>Record payment</Btn> : <div className="flex-1 text-xs text-slate2">Payment recorded</div>}
        <button ref={actionTrigger} type="button" aria-label={`More actions for ${tenant.name}`} aria-haspopup="dialog" aria-expanded={actionsOpen} onClick={() => setActionsOpen(true)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-slate2 hover:bg-mist"><MoreHorizontal className="h-5 w-5" /></button>
      </div>
      <ActionSheet title={tenant.name} subtitle={`Room ${roomNumber} · Bed ${bed.bed_number}`} open={actionsOpen} onClose={closeActions}>
            {[
              [occ.notice_end_date ? 'Edit vacate notice' : 'Schedule vacate', () => { setScheduleOnly(true); setVacating(true); }],
              ['Move to another bed', () => setMoving(true)],
              ['View tenant', () => onViewTenant?.(tenant.id)],
              ...(isPaid ? [['Undo payment', () => setConfirmUndo(true)]] : []),
              ['Vacate', () => { setScheduleOnly(false); setVacating(true); }],
            ].map(([label, fn]) => <button key={label} type="button" className="block min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-mist" onClick={() => chooseAction(fn)}>{label}</button>)}

      </ActionSheet>
      {confirmUndo && <div className="mt-2"><ConfirmInline message="Undo this payment?" confirmLabel="Undo payment" onCancel={() => setConfirmUndo(false)} onConfirm={async () => { await onMarkUnpaid(tenant.id); setConfirmUndo(false); }} /></div>}

      {moving && (
        <MoveBedForm
          tenant={tenant}
          fromRoomId={roomId}
          rooms={rooms}
          saving={moveSaving}
          onCancel={() => setMoving(false)}
          onConfirm={async (destRoomId, destBedId, destRoomNumber) => {
            setMoveSaving(true);
            try {
              await onMove(tenant.id, destRoomId, destBedId, destRoomNumber, bed.bed_number);
              setMoving(false);
            } finally {
              setMoveSaving(false);
            }
          }}
        />
      )}

      {vacating && (
        <VacateModal
          tenant={{
            id: tenant.id,
            name: tenant.name,
            phone: tenant.phone,
            roomNumber,
            bedNumber: bed.bed_number,
            depositAmount: Number(occ.deposit_amount ?? 0),
            depositStatus: occ.deposit_status ?? 'none',
            noticeEndDate: occ.notice_end_date,
            joinDate: occ.start_date,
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

function RoomDetail({ room, rooms, selectedPropertyId, organizationId, upiId, onClose, onAssign, onAssignBed, onRoomUpdate, onViewTenant, onDeleteRoom, onConvertBooking, onBookingsChange }) {
  const toast = useToast();
  const occupied = room.beds.filter(b => b.tenant).length;
  const reserved = room.beds.filter(b => !b.tenant && b.booking).length;
  const capacity = room.beds.length;
  const vacant = capacity - occupied - reserved;
  const unpaid = room.beds.filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid')).length;
  const revenue = room.beds.reduce((s, b) => s + Number(b.occupancy?.monthly_rent || 0), 0);
  const pendingAmt = room.beds
    .filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid'))
    .reduce((s, b) => {
      const fin = roomRentFinancials(b.occupancy, b.tenant?.bookingAdvance);
      return s + Number(b.rentPayment?.amount ?? (fin.balance > 0 ? fin.balance : fin.breakdown.rent));
    }, 0);
  const [collectingBed, setCollectingBed] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingRoomNumber, setEditingRoomNumber] = useState(false);
  const [roomNumberDraft, setRoomNumberDraft] = useState(room.room_number);
  const [savingRoomNumber, setSavingRoomNumber] = useState(false);
  const [markingAllPaid, setMarkingAllPaid] = useState(false);
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);

  async function handleMarkAllPaid() {
    const unpaidBeds = room.beds.filter(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid'));
    if (!unpaidBeds.length) return;
    setMarkingAllPaid(true);
    try {
      const records = await Promise.all(unpaidBeds.map(async bed => ({ bed, record: await fetchCurrentMonthPaymentRecord(selectedPropertyId, bed.tenant.id) })));
      if (records.some(({record})=>!record || record.status === 'paid')) throw new Error('Rent records changed. Refresh and review individual payments.');
      const total = records.reduce((sum,{record})=>sum+Number(record.amount),0);
      if (Math.round(total*100) !== Math.round(pendingAmt*100)) throw new Error('Amounts changed. Refresh and review before recording.');
      const results = await Promise.allSettled(records.map(async ({bed,record})=>{
        await markRecordPaid(record.id, Number(record.amount), null, dateInIndia());
        await syncOccupancyPaymentStatus(bed.tenant.id, 'Paid');
      }));
      const succeeded=results.filter(r=>r.status==='fulfilled').length;
      if(succeeded===records.length) toast.success(`${succeeded} payments recorded`);
      else toast.warning(`${succeeded} fully synced. Review remaining payments before retrying.`);
    } catch(e) { toast.error(e.message); }
    finally { setMarkingAllPaid(false); onRoomUpdate(); }
  }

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

  async function handleConfirmPaid(amountCollected, deductionReason, receiptDate) {
    const { tenantId, name, id } = collectingBed;
    await markRecordPaid(id, amountCollected, deductionReason, receiptDate);
    try {
      await syncOccupancyPaymentStatus(tenantId, 'Paid');
    } catch (e) { toast.warning('Payment recorded, but room status could not sync. Refresh rooms.'); }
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
      await markRecordUnpaid(record.id);
      await syncOccupancyPaymentStatus(tenantId, 'Unpaid');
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

  async function handleBook(bed, { name, phone, advanceAmount, expectedJoinDate }) {
    try {
      await createBooking(selectedPropertyId, organizationId, {
        roomId: room.id,
        bedId: bed.id,
        name, phone, advanceAmount, expectedJoinDate,
      });
      toast.success(`Bed ${bed.bed_number} booked for ${name}`);
      await onRoomUpdate();
      onBookingsChange?.();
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

  async function handleVacate(tenantId, { endDate, depositAction, scheduleOnly = false } = {}) {
    const bed = room.beds.find(b => b.tenant?.id === tenantId);
    const name = bed?.tenant?.name ?? 'Tenant';
    const today = dateInIndia();
    const isAdvanceNotice = scheduleOnly;
    if (!endDate || (scheduleOnly ? endDate < today : endDate > today || (bed?.occupancy?.start_date && endDate < bed.occupancy.start_date))) {
      toast.error('Choose a valid move-out date.');
      return false;
    }
    try {
      if (isAdvanceNotice) {
        await giveVacateNotice(tenantId, { endDate, depositAction });
        logActivity(selectedPropertyId, organizationId, 'tenant_vacate_notice', `${name} gave notice to vacate Room ${room.room_number} Bed ${bed?.bed_number ?? ''} on ${endDate}`);
        toast.success(`Notice recorded — ${name} vacates on ${endDate}`);
      } else {
        await vacateTenant(tenantId, { endDate, depositAction });
        logActivity(selectedPropertyId, organizationId, 'tenant_vacated', `${name} vacated Room ${room.room_number} Bed ${bed?.bed_number ?? ''}`);
        toast.success(`${name} vacated`);
      }
      await onRoomUpdate();
      return true;
    } catch (e) { toast.error(e.message); return false; }
  }

  async function handleCancelNotice(tenantId) {
    try { await cancelVacateNotice(tenantId); await onRoomUpdate(); toast.success('Vacate notice cancelled'); } catch (e) { toast.error(e.message); }
  }

  async function handleMove(tenantId, destRoomId, destBedId, destRoomNumber, fromBedNumber) {
    const bed = room.beds.find(b => b.tenant?.id === tenantId);
    const name = bed?.tenant?.name ?? 'Tenant';
    try {
      await moveTenant(tenantId, { roomId: destRoomId, bedId: destBedId });
      logActivity(selectedPropertyId, organizationId, 'tenant_moved', `${name} moved from Room ${room.room_number} Bed ${fromBedNumber} → Room ${destRoomNumber}`);
      toast.success(`${name} moved to Room ${destRoomNumber}`);
      onRoomUpdate();
    } catch (e) {
      toast.error(e.message);
      throw e;
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-mist/50 p-4 sm:p-5">
        <div>
          <div className="flex items-center gap-2">
            <IconBtn variant="ghost" onClick={onClose} className="sm:hidden">
              <ArrowLeft className="h-4 w-4" />
            </IconBtn>
            {editingRoomNumber ? (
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
                <h2 className="font-semibold text-ink text-lg">Room {room.room_number}{isAcRoom(room.id) ? " · AC" : ""}</h2>
                <IconBtn variant="ghost" onClick={() => { setRoomNumberDraft(room.room_number); setEditingRoomNumber(true); }} title="Rename room">
                  <Pencil className="h-3.5 w-3.5 text-slate2" />
                </IconBtn>
              </div>
            )}
          </div>
          <p className="mt-1 text-sm text-slate2">{room.property?.name} · {occupied} occupied · {vacant} vacant{reserved > 0 ? ` · ${reserved} reserved` : ''}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium tabular-nums">
            {isAcRoom(room.id) && <span className="rounded-md border border-border bg-white px-2 py-1">AC · {fmt(AC_MONTHLY_RENT)} / bed / month</span>}
            {revenue > 0 && <span className="rounded-md border border-border bg-white px-2 py-1">{fmt(revenue)} / month</span>}
            {unpaid > 0 && <span className="rounded-md bg-coral/10 px-2 py-1 text-coral">{fmt(pendingAmt)} unpaid</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {unpaid > 0 && (
            <Btn variant="secondary" size="sm" onClick={() => setConfirmMarkAll(true)} disabled={markingAllPaid}>
              {markingAllPaid ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Mark all paid
            </Btn>
          )}
          {hasAvailable && (
            <Btn variant="primary" size="sm" onClick={() => onAssign(room)}>
              <Plus className="h-4 w-4" />
              Assign bed
            </Btn>
          )}
          {occupied === 0 && (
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

      {confirmMarkAll && unpaid > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-amber/5 p-4">
          <p className="flex-1 text-sm text-ink">Record {fmt(pendingAmt)} for {unpaid} unpaid {unpaid === 1 ? 'bed' : 'beds'} in this room?</p>
          <Btn variant="secondary" size="sm" onClick={() => setConfirmMarkAll(false)}>Cancel</Btn>
          <Btn size="sm" variant="primary" onClick={() => { setConfirmMarkAll(false); void handleMarkAllPaid(); }}>Record payments</Btn>
        </div>
      )}
      <div className="divide-y divide-border">
        {room.beds.map(bed => (
          <BedRow
            organizationId={organizationId}
            key={bed.id}
            bed={bed}
            roomNumber={room.room_number}
            roomId={room.id}
            rooms={rooms}
            upiId={upiId}
            onMarkPaid={handleMarkPaid}
            onMarkUnpaid={handleMarkUnpaid}
            onVacate={handleVacate}
            onCancelNotice={handleCancelNotice}
            onMove={handleMove}
            onViewTenant={onViewTenant}
            onDeleteBed={handleDeleteBed}
            onBook={data => handleBook(bed, data)}
            onCancelBooking={handleCancelBooking}
            onConvertBooking={onConvertBooking}
            onAssign={!bed.tenant && !bed.booking && onAssignBed ? bedId => onAssignBed({ propertyId: selectedPropertyId, roomId: room.id, bedId }) : undefined}
          />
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
              const amount = Math.round(value * 100) / 100;
              if (!Number.isFinite(amount) || amount <= 0) throw new Error('Invalid rent charge');
              const { data, error } = await supabase.from('payment_records').update({ amount }).eq('id', collectingBed.id).eq('status', collectingBed.status).neq('status', 'paid').eq('amount', collectingBed.amount).select('id').single();
              if (error || !data) throw error || new Error('Rent charge changed');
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
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-ink">Add Room</h3>
          <button type="button" onClick={onCancel} className="text-slate2 hover:text-ink"><X className="h-5 w-5" /></button>
        </div>
        {err && <p className="mb-3 text-sm text-coral">{err}</p>}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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

export default function RoomsPage({ selectedPropertyId, properties, onAssignBed, onViewTenant, onConvertBooking, roomsVersion, onBookingsChange, active, onOccupancyChange }) {
  const toast = useToast();
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [error, setError] = useState('');
  const [addingRoom, setAddingRoom] = useState(false);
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
  const visibleRooms = rooms.filter(room =>
    (`${room.property.name} room ${room.room_number}`.toLowerCase().includes(search) || room.beds.some(bed => bed.tenant?.name?.toLowerCase().includes(search))) &&
    (roomFilter === 'all' || (roomFilter === 'vacant' && room.beds.some(b => !b.tenant && !b.booking && b.status === 'available')) || (roomFilter === 'notice' && room.beds.some(b => b.tenant && b.occupancy?.notice_end_date)))
  );

  const roomSections = properties.map(property => {
    const matches = visibleRooms.filter(room => room.property.id === property.id);
    return matches.length > 0 && (
      <section key={property.id} className="space-y-1">
        <h2 className="px-3 pb-1 pt-3 text-xs font-semibold text-slate2">{property.name}</h2>
        {matches.map(room => (
          <RoomCard key={room.id} room={room} isSelected={selectedRoom?.id === room.id}
            onClick={() => setSelectedRoom(room)} />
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
      setSelectedRoom(current => {
        if (current) {
          const refreshed = data.find(room => room.id === current.id);
          if (refreshed) return refreshed;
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
    if (active && window.innerWidth < 640) setSelectedRoom(null);
  }, [active]);

  async function refreshAfterRoomChange() {
    await load();
    onOccupancyChange?.();
  }

  const stats = useMemo(() => {
    const totalBeds = properties.reduce((sum, property) => {
      const recordedBeds = rooms.filter(room => room.property.id === property.id)
        .reduce((count, room) => count + room.beds.length, 0);
      return sum + (property.total_beds || recordedBeds);
    }, 0);
    const occupied = rooms.reduce((s, r) => s + r.beds.filter(b => b.tenant).length, 0);
    const reserved = rooms.reduce((s, r) => s + r.beds.filter(b => !b.tenant && b.booking).length, 0);
    const notices = rooms.reduce((sum, room) => sum + room.beds.filter(b => b.tenant && b.occupancy?.notice_end_date).length, 0);
    const unpaidRooms = rooms.filter(r => r.beds.some(b => b.tenant && (b.rentPayment ? b.rentPayment.status !== 'paid' : b.occupancy?.payment_status === 'Unpaid'))).length;
    return { totalBeds, occupied, reserved, notices, unpaidRooms, vacant: Math.max(0, totalBeds - occupied - reserved) };
  }, [rooms, properties]);

  const allBookedBeds = useMemo(() => {
    const list = [];
    for (const r of rooms) {
      for (const b of r.beds) {
        if (!b.tenant && b.booking) {
          list.push({ room: r, bed: b, booking: b.booking });
        }
      }
    }
    return list;
  }, [rooms]);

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
      setSelectedRoom(null);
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

  const summaryStrip = (
    <div className="mb-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-semibold tracking-tight text-ink">Rooms</h1><p className="mt-1 text-sm text-slate2">Availability, bookings and room assignments.</p></div>
        <Btn variant="primary" onClick={() => setAddingRoom(true)}>
          <Plus className="h-4 w-4" /> Add room
        </Btn>
      </div>
      <StatStrip stats={[
        { label: 'Total rooms',     value: rooms.length,                          color: 'text-ink' },
        { label: 'Occupancy',       value: `${Math.round((stats.occupied / (stats.totalBeds || 1)) * 100)}%` },
        { label: 'Vacant beds',     value: stats.vacant,      color: (stats.vacant) > 0 ? 'text-amber' : 'text-success' },
        { label: 'Vacate notice', value: stats.notices, color: stats.notices ? 'text-amber' : 'text-slate2' },
      ]} />

    </div>
  );

  const bookedBedsSection = allBookedBeds.length > 0 ? (
    <div className="mb-4 rounded-2xl border border-amber/20 bg-amber/[0.04] p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <Bookmark className="h-4 w-4 text-amber" />
          <span className="text-xs font-bold uppercase tracking-wider text-amber">
            Booked Beds ({allBookedBeds.length})
          </span>
        </div>
        <span className="text-[11px] font-medium text-slate2">
          Reserved beds awaiting check-in
        </span>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {allBookedBeds.map(({ room, bed, booking }) => (
          <div
            key={booking.id}
            className="flex flex-col justify-between rounded-xl border border-black/[0.06] bg-white p-3 shadow-xs"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-block rounded-md bg-amber/10 px-1.5 py-0.5 text-[10px] font-bold text-amber">
                    Room {room.room_number} · Bed {bed.bed_number}
                  </span>
                  <p className="mt-1 text-sm font-semibold text-ink truncate">{booking.name}</p>
                </div>
                {booking.phone && (
                  <span className="text-xs text-slate2 tabular-nums">{booking.phone}</span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate2">
                {booking.advance_amount > 0 ? `Advance ${fmt(booking.advance_amount)}` : 'No advance'}
                {booking.expected_join_date ? ` · Joining ${formatJoinDate(booking.expected_join_date)}` : ''}
              </p>
            </div>

            <div className="mt-2.5 flex items-center gap-2 pt-2 border-t border-black/[0.04]">
              <button
                type="button"
                onClick={() => onConvertBooking({
                  property_id: room.property.id,
                  ...booking,
                  room_id: room.id,
                  bed_id: bed.id,
                  roomNumber: room.room_number,
                  bedNumber: bed.bed_number,
                })}
                className="flex-1 flex min-h-11 items-center justify-center gap-1 rounded-lg bg-green text-white py-1.5 text-xs font-semibold hover:bg-green-hover transition-colors shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Convert to Tenant
              </button>
              <button
                type="button"
                onClick={() => setSelectedRoom(room)}
                className="min-h-11 px-2.5 py-1.5 rounded-lg border border-border text-xs font-medium text-slate2 hover:text-ink hover:bg-mist transition-colors"
              >
                View
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  ) : null;


  if (selectedRoom && isMobile) {
    return (
      <div className="flex flex-col" style={{ minHeight: 'calc(100dvh - 160px)' }}>
        <button
          type="button"
          onClick={() => setSelectedRoom(null)}
          className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-slate2 hover:text-ink transition-colors self-start px-3 rounded-xl bg-white border border-border"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>All Rooms</span>
        </button>
        {refreshError}
        <Card className="flex-1 rounded-xl overflow-hidden">
          <RoomDetail
            key={selectedRoom.id}
            room={selectedRoom}
            rooms={rooms.filter(room => room.property.id === selectedRoom.property.id)}
            selectedPropertyId={selectedRoom.property.id}
            organizationId={selectedRoom.property.organization_id}
            upiId={selectedRoom.property.upi_id}
            onClose={() => setSelectedRoom(null)}
            onAssign={handleAssign}
            onAssignBed={onAssignBed}
            onRoomUpdate={refreshAfterRoomChange}
            onDeleteRoom={handleDeleteRoom}
            onViewTenant={onViewTenant}
            onConvertBooking={booking => onConvertBooking({ ...booking, property_id: selectedRoom.property.id })}
            onBookingsChange={onBookingsChange}
          />
        </Card>
      </div>
    );
  }

  return (
    <div>
      {refreshError}
      {summaryStrip}
      {!error && <AvailabilityPanel rooms={rooms} onOpenRoom={setSelectedRoom} />}
      {bookedBedsSection}
      <div className="mb-3 flex flex-wrap gap-2">{[['all','All rooms'],['vacant','Vacant'],['notice','On notice']].map(([id,label]) => <Btn key={id} size="sm" variant={roomFilter === id ? 'primary' : 'secondary'} aria-pressed={roomFilter === id} className="min-h-11" onClick={() => setRoomFilter(id)}>{label}</Btn>)}</div>

      {rooms.length > 0 && (
        <label className="mb-3 flex max-w-sm items-center gap-2 rounded-xl border border-border bg-white px-3 focus-within:border-green">
          <Search className="h-4 w-4 text-slate2" aria-hidden="true" />
          <input type="search" aria-label="Find a room or tenant" placeholder="Find a room or tenant"
            value={roomQuery} onChange={event => setRoomQuery(event.target.value)}
            className="min-h-11 w-full bg-transparent text-sm outline-none" />
        </label>
      )}
      <div className="hidden sm:grid sm:grid-cols-[minmax(190px,1fr)_minmax(0,2.2fr)] items-start gap-4">
        <div className="flex max-h-[65vh] min-w-0 flex-col gap-1 overflow-y-auto rounded-2xl border border-border bg-white p-1.5">
          {rooms.length === 0 ? (
            <Card>
              <div className="flex flex-col items-center gap-3 py-8 px-4 text-center">
                <BedDouble className="h-10 w-10 text-slate2/40" />
                <div>
                  <p className="font-semibold text-ink">No rooms yet</p>
                  <p className="text-sm text-slate2 mt-1">Add your first room to start assigning beds to tenants.</p>
                </div>
                <button type="button" onClick={() => setAddingRoom(true)} className="flex items-center gap-2 rounded-xl bg-green text-white px-4 py-2.5 text-sm font-bold hover:bg-green-hover transition-colors">
                  <Plus className="h-4 w-4" /> Add First Room
                </button>
              </div>
            </Card>
          ) : visibleRooms.length === 0 ? <p className="p-3 text-sm text-slate2">No matching rooms</p> : roomSections}
        </div>

        <Card className="min-w-0 overflow-hidden flex flex-col">
          {selectedRoom ? (
            <RoomDetail
              key={selectedRoom.id}
              room={selectedRoom}
              rooms={rooms.filter(room => room.property.id === selectedRoom.property.id)}
              selectedPropertyId={selectedRoom.property.id}
              organizationId={selectedRoom.property.organization_id}
              upiId={selectedRoom.property.upi_id}
              onClose={() => setSelectedRoom(null)}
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
              title="Select a room"
              body="Choose a room from the list to view bed details."
            />
          )}
        </Card>
      </div>

      <div className="sm:hidden flex flex-col gap-2">
        {rooms.length === 0 ? (
          <Card>
            <div className="flex flex-col items-center gap-3 py-10 px-4 text-center">
              <BedDouble className="h-10 w-10 text-slate2/40" />
              <div>
                <p className="font-semibold text-ink">No rooms yet</p>
                <p className="text-sm text-slate2 mt-1">Set up your rooms and beds to start managing tenants.</p>
              </div>
              <button type="button" onClick={() => setAddingRoom(true)} className="flex items-center gap-2 rounded-xl bg-green text-white px-4 py-2.5 text-sm font-bold hover:bg-green-hover transition-colors">
                <Plus className="h-4 w-4" /> Add First Room
              </button>
            </div>
          </Card>
        ) : visibleRooms.length === 0 ? <p className="p-3 text-sm text-slate2">No matching rooms</p> : roomSections}
      </div>

      {addingRoom && (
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
