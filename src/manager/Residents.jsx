import { useState } from 'react';
import { BedDouble, CalendarDays, Plus } from 'lucide-react';
import { Btn, Card } from '../components/ui';
import { getIdPhotoUrl } from '../services/incomeService';
import { ActionRow, ActionSheet, AmountField, Field, ManagerStatus, Notice, PageTitle, ReceiptFields, RowList, inputClass } from './ui';
import { daysBetween, displayDay, money, nextAnchor, paise, rentState } from './datesMoney';

function bedLabel(room, bed) {
  return `Room ${room.room_number} · Bed ${bed.bed_number}`;
}

export function RoomsScreen({ data, showAction }) {
  const [roomId, setRoom] = useState(null);
  const room = data.rooms.find(item => item.id === roomId);
  const bookings = data.bookings.filter(item => item.status === 'pending');
  return (
    <div className="space-y-3">
      <PageTitle title={room ? `Room ${room.room_number}` : 'Rooms'} action={
        room ? <Btn className="min-h-11" onClick={() => setRoom(null)}>All rooms</Btn>
          : <Btn variant="secondary" className="min-h-11" onClick={() => showAction('room')}><Plus className="h-4 w-4" /> Add room</Btn>
      } />
      {room ? (
        <RowList label="Beds" empty="No rentable beds in this room.">
          {room.beds.map(bed => {
            const stay = data.stays.find(item => item.bed_id === bed.id && item.status === 'active');
            const booking = bookings.find(item => item.bed_id === bed.id);
            const label = stay ? 'Occupied' : booking ? 'Reserved' : 'Available';
            return <ActionRow key={bed.id} title={`Bed ${bed.bed_number}`} detail={stay && booking ? `${stay.name} · future booking` : stay?.name ?? booking?.name}
              status={<ManagerStatus label={label} />}
              onClick={() => showAction('bed', { bed, room, stay, booking })} />;
          })}
        </RowList>
      ) : (
        <RowList label="Rooms" empty="Add your first room and its beds.">
          {data.rooms.map(item => {
            const occupied = item.beds.filter(bed => bed.status === 'occupied').length;
            const reserved = item.beds.filter(bed => bed.status === 'reserved').length;
            return <ActionRow key={item.id} title={`Room ${item.room_number}`}
              detail={`${occupied} occupied · ${item.beds.length - occupied - reserved} available · ${reserved} reserved`}
              onClick={() => setRoom(item.id)} />;
          })}
        </RowList>
      )}
      {!room && data.bookings.length > 0 && (
        <div className="space-y-1.5">
          <h2 className="px-1 text-sm font-semibold text-slate2">Bookings</h2>
          <RowList label="Bookings" empty="No pending bookings.">
            {data.bookings.map(booking => <ActionRow key={booking.id} title={booking.name}
              detail={booking.status === 'cancelled' ? `${money(booking.held_paise)} held after cancellation` : `Expected ${displayDay(booking.expected_join_date)} · ${money(booking.held_paise)} held`}
              status={<ManagerStatus label={booking.status === 'cancelled' ? 'Cancelled' : 'Reserved'} />}
              onClick={() => showAction('booking', booking)} />)}
          </RowList>
        </div>
      )}
    </div>
  );
}

export function ResidentsScreen({ data, showAction }) {
  const [search, setSearch] = useState('');
  const [past, setPast] = useState(false);
  const matching = data.stays.filter(stay => (stay.status !== 'active') === past
    && `${stay.name} ${stay.room_number} ${stay.phone ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <PageTitle title="Tenants" action={<Btn variant="secondary" className="min-h-11" onClick={() => showAction('admit')}><Plus className="h-4 w-4" /> Check in</Btn>} />
      <input aria-label="Search tenants" type="search" placeholder="Name, room or phone" value={search} onChange={event => setSearch(event.target.value)} className={inputClass} />
      <div className="flex gap-1">
        <Btn variant={!past ? 'secondary' : 'ghost'} aria-pressed={!past} className="min-h-11" onClick={() => setPast(false)}>Current</Btn>
        <Btn variant={past ? 'secondary' : 'ghost'} aria-pressed={past} className="min-h-11" onClick={() => setPast(true)}>Past</Btn>
      </div>
      <RowList label={past ? 'Past tenants' : 'Current tenants'} empty="No tenants match.">
        {matching.map(stay => {
          const bill = data.bills.find(item => item.occupancy_id === stay.id && Number(item.outstanding_paise) > 0);
          const label = past ? 'Moved out' : bill ? rentState(bill, data.today) : stay.billing ? 'Up to date' : 'Review billing';
          return <ActionRow key={stay.id} title={stay.name}
            detail={`Room ${stay.room_number} · Bed ${stay.bed_number}${!past && stay.planned_departure ? ' · On notice' : ''}`}
            status={<ManagerStatus label={label} />} onClick={() => showAction('resident', stay)} />;
        })}
      </RowList>
    </div>
  );
}

function StayProfile({ item, data, settings, showAction, showRent, onClose }) {
  const [photo, setPhoto] = useState(null);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const open = data.bills.filter(bill => bill.occupancy_id === item.id && Number(bill.outstanding_paise) > 0);
  const balance = open.reduce((sum, bill) => sum + Number(bill.outstanding_paise), 0);
  const noticeDays = item.notice_given_on && item.left_on ? daysBetween(item.notice_given_on, item.left_on) : null;
  return (
    <ActionSheet title={item.name} subtitle={`Room ${item.room_number} · Bed ${item.bed_number}`} onClose={onClose}>
      <div className="space-y-2 rounded-xl border border-border p-3">
        <p className="font-semibold">{money(item.rent_paise)} <span className="text-sm font-normal text-slate2">/ month</span></p>
        <p className="text-sm text-slate2">{balance > 0 ? `${money(balance)} outstanding` : 'No open rent bills'}</p>
        <Btn variant="primary" className="min-h-11 w-full" onClick={() => showRent(item.id)}>View rent</Btn>
      </div>
      {item.phone && (
        <div className="flex gap-2">
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-border text-sm font-semibold" href={`tel:${item.phone}`}>Call</a>
          <a className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-leaf/30 text-sm font-semibold text-green-hover"
            href={`https://wa.me/${item.phone.replace(/\D/g,'')}`} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>
      )}
      {item.planned_departure && item.status === 'active' && (
        <Notice>Planned move-out {displayDay(item.planned_departure)}. This bed stays occupied until you confirm departure.</Notice>
      )}
      {item.left_on && <Notice>Left {displayDay(item.left_on)}. {noticeDays == null ? 'No notice recorded.' : `${noticeDays} days’ notice · ${noticeDays >= settings.notice_days ? 'qualifies for deposit return' : 'review deposit terms'}.`}</Notice>}
      <details className="rounded-xl border border-border">
        <summary className="cursor-pointer px-3 py-3 text-sm font-medium">Stay details</summary>
        <dl className="grid gap-2 border-t border-border p-3 text-sm">
          <div className="flex justify-between gap-2"><dt className="text-slate2">Joined</dt><dd>{displayDay(item.joined_on)}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate2">Billing day</dt><dd>{item.billing?.anchor_day ?? 'Verify schedule'}</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-slate2">Deposit held</dt><dd>{money(item.deposit_paise)}</dd></div>
          {item.emergency_contact && <div className="flex justify-between gap-2"><dt className="text-slate2">Emergency contact</dt><dd>{item.emergency_contact}</dd></div>}
          {item.employer && <div className="flex justify-between gap-2"><dt className="text-slate2">Employer</dt><dd>{item.employer}</dd></div>}
        </dl>
        {item.bed_moves?.length > 0 && <ul aria-label="Bed changes" className="space-y-1 border-t border-border p-3 text-sm text-slate2">
          {item.bed_moves.map(move => <li key={move.id}>{displayDay(move.date)} · {move.from_room}/{move.from_bed} → {move.to_room}/{move.to_bed}</li>)}
        </ul>}
        {item.photo_path && <div className="space-y-2 border-t border-border p-3">
          <Btn variant="secondary" disabled={loadingPhoto} onClick={async () => {
            setLoadingPhoto(true);
            try { setPhoto(await getIdPhotoUrl(item.photo_path) || 'unavailable'); }
            catch { setPhoto('unavailable'); }
            finally { setLoadingPhoto(false); }
          }}>{loadingPhoto ? 'Loading document' : 'View stored ID document'}</Btn>
          {photo === 'unavailable' ? <Notice error>Could not open this document.</Notice> : photo &&
            <a className="block text-sm font-semibold text-green-hover underline" href={photo} target="_blank" rel="noreferrer">Open private document link</a>}
        </div>}
        {item.status === 'active' && (
          <div className="flex flex-wrap gap-2 border-t border-border p-3">
            <Btn variant="secondary" onClick={() => showAction('details',item)}>Edit contact</Btn>
            <Btn variant="secondary" onClick={() => showAction('move',item)}>Move bed</Btn>
            {item.billing && <Btn variant="secondary" onClick={() => showAction('anchor',item)}>Change billing day</Btn>}
          </div>
        )}
      </details>
      {item.status === 'active' ? (
        <div className="flex flex-wrap gap-2">
          <Btn variant="secondary" className="min-h-11" onClick={() => showAction('notice',item)}>{item.planned_departure ? 'Edit notice' : 'Record notice'}</Btn>
          {item.planned_departure && <Btn className="min-h-11" onClick={() => showAction('clear_notice',item)}>Cancel notice</Btn>}
          <Btn variant="danger" className="min-h-11" onClick={() => showAction('depart',item)}>Confirm move-out</Btn>
        </div>
      ) : Number(item.deposit_paise) > 0 && (
        <Btn variant="primary" className="min-h-11 w-full" onClick={() => showAction('deposit',item)}>Settle deposit</Btn>
      )}
    </ActionSheet>
  );
}

function BookingOrArrival({ kind, item, data, settings, property, save, onClose }) {
  const reserving = kind === 'reserve';
  const booking = item?.booking;
  const lead = item?.lead;
  const fixedBed = booking?.bed_id ?? item?.bed?.id;
  const defaultRent = booking?.agreed_rent_paise ?? 0;
  const [rent, setRent] = useState(defaultRent ? Number(defaultRent) / 100 : '');
  const [advance, setAdvance] = useState(defaultRent ? Math.round(Number(defaultRent) * settings.advance_percent / 100) / 100 : '');
  const [arrival, setArrival] = useState({ join_on: data.today, anchor_day: Number(data.today.slice(8)) });
  const [fee, setFee] = useState(Number(settings.admission_paise) / 100);
  const [deposit, setDeposit] = useState(Number(settings.deposit_paise) / 100);
  const held = Number(booking?.held_paise ?? 0) / 100;
  const due = Math.round((Number(rent) + Number(fee) + Number(deposit) - held) * 100);
  const beds = data.rooms.flatMap(room => room.beds.filter(bed => reserving
    ? bed.status === 'available' || (bed.status === 'occupied' && data.stays.some(stay => stay.bed_id === bed.id && stay.planned_departure))
    : bed.status === 'available').map(bed => ({ value: bed.id, label: bedLabel(room, bed) })));
  const bed = data.rooms.flatMap(room => room.beds.map(item => ({ ...item, label: bedLabel(room,item) }))).find(item => item.id === fixedBed);
  const today = data.today;

  function updateRent(event) {
    setRent(event.target.value);
    if (reserving) setAdvance(Math.round(Number(event.target.value) * settings.advance_percent) / 100);
  }

  async function saveArrival(form) {
    const payload = {
      ...form, property_id: property.id, bed_id: fixedBed ?? form.bed_id,
      rent_paise: paise(form.rent), join_on: form.join_on,
    };
    if (reserving) {
      await save('reserve', { ...payload, lead_id: lead?.id ?? null, advance_paise: paise(form.advance || '0') });
    } else {
      await save('admit', { ...payload, booking_id: booking?.id ?? null, anchor_day: arrival.anchor_day,
        admission_paise: paise(form.fee), deposit_paise: paise(form.deposit), amount_paise: paise(form.amount) });
    }
  }

  return (
    <ActionSheet title={reserving ? 'Reserve bed' : 'Check in resident'} subtitle={`${property.name}${bed ? ` · ${bed.label}` : ''}`}
      onClose={onClose} onSave={saveArrival} submitLabel={reserving ? 'Save reservation' : 'Confirm check-in'}>
      {!fixedBed && <Field label="Bed" name="bed_id" options={[{ value: '', label: 'Choose a bed' }, ...beds]} />}
      <Field label="Resident name" name="name" defaultValue={booking?.name ?? lead?.name ?? ''} autoComplete="off" />
      <Field label="Mobile number" name="phone" type="tel" defaultValue={booking?.phone ?? lead?.phone ?? ''} />
      {!reserving && <>
        <Field label="Emergency contact" name="emergency_contact" required={false} type="tel" />
        <Field label="Employer or company" name="employer" required={false} />
      </>}
      {Object.keys(settings.rent_defaults ?? {}).length > 0 && !booking?.agreed_rent_paise && (
        <Field label="Room rate default" name="rate" required={false} options={[
          { value: '', label: 'Enter agreed rent' }, ...Object.entries(settings.rent_defaults).map(([label, value]) => ({ value, label: `${label} · ${money(value)}` })),
        ]} onChange={event => { if (event.target.value) updateRent({ target: { value: Number(event.target.value) / 100 } }); }} />
      )}
      <AmountField name="rent" label="Agreed monthly rent (₹)" value={rent} onChange={updateRent} readOnly={Boolean(booking?.agreed_rent_paise)} />
      {reserving ? <>
        <Field label="Expected move-in" name="join_on" type="date" min={today} defaultValue={lead?.move_in_on ?? today} />
        <AmountField name="advance" label="Advance received (₹)" value={advance} onChange={event => setAdvance(event.target.value)} />
        {Number(advance) > 0 && <ReceiptFields today={today} />}
      </> : <>
        <Field label="Actual move-in" name="join_on" type="date" max={today} value={arrival.join_on} onChange={event => {
          if (event.target.value) setArrival({ join_on: event.target.value, anchor_day: Number(event.target.value.slice(8)) });
        }} />
        <Field label="Monthly billing day" name="billing_day" type="number" min="1" max="31" value={arrival.anchor_day}
          onChange={event => setArrival(state => ({ ...state, anchor_day: event.target.value }))} />
        <Field key={`${arrival.join_on}-${arrival.anchor_day}`} label="Next full rent due" name="next_due_on" type="date"
          defaultValue={nextAnchor(arrival.join_on, Math.min(31, Math.max(1, Number(arrival.anchor_day) || 1)))} />
        <AmountField name="fee" label="Admission fee (₹)" value={fee} onChange={event => setFee(event.target.value)} />
        <AmountField name="deposit" label="Security deposit (₹)" value={deposit} onChange={event => setDeposit(event.target.value)} />
        <Notice>{money(due)} to collect at arrival{held > 0 ? ` after ${money(held * 100)} advance` : ''}.</Notice>
        <AmountField key={due} label="Verified amount received (₹)" defaultValue={due > 0 ? due / 100 : ''} />
        <ReceiptFields today={today} />
      </>}
    </ActionSheet>
  );
}

export function ResidentAction({ kind, item, data, settings, property, showAction, showRent, save, onClose }) {
  const [refund, setRefund] = useState(false);
  const [returned, setReturned] = useState(true);
  const today = data.today;

  if (kind === 'resident') return <StayProfile {...{ item, data, settings, showAction, showRent, onClose }} />;
  if (kind === 'admit' || kind === 'reserve') return <BookingOrArrival {...{ kind, item, data, settings, property, save, onClose }} />;
  if (kind === 'bed') {
    return (
      <ActionSheet title={bedLabel(item.room,item.bed)} subtitle={property.name} onClose={onClose}>
        {item.stay && <Btn variant="primary" className="min-h-11 w-full" onClick={() => showAction('resident', item.stay)}>{item.stay.name}</Btn>}
        {item.booking ? (
          <Btn variant="secondary" className="min-h-11 w-full" onClick={() => showAction('booking', item.booking)}>View reservation</Btn>
        ) : (
          <>
            {!item.stay && <Btn variant="primary" className="min-h-11 w-full" onClick={() => showAction('admit',item)}>Check in</Btn>}
            {(!item.stay || item.stay.planned_departure) && <Btn variant="secondary" className="min-h-11 w-full" onClick={() => showAction('reserve',item)}>Reserve bed</Btn>}
          </>
        )}
      </ActionSheet>
    );
  }
  if (kind === 'booking') {
    return (
      <ActionSheet title={item.name} subtitle={property.name} onClose={onClose}>
        <p>{item.status === 'pending' ? `Expected ${displayDay(item.expected_join_date)}` : 'Cancelled reservation'}</p>
        <Notice>{money(item.held_paise)} advance held</Notice>
        {item.status === 'pending' && (
          <Btn variant="primary" className="min-h-11 w-full" onClick={() => showAction('admit',{ booking:item })}>Check in</Btn>
        )}
        <Btn variant="secondary" className="min-h-11 w-full" onClick={() => showAction('cancel',item)}>
          {item.status === 'cancelled' ? 'Settle remaining advance' : 'Cancel booking'}
        </Btn>
      </ActionSheet>
    );
  }
  if (kind === 'cancel') {
    return (
      <ActionSheet title={item.status === 'cancelled' ? 'Settle booking advance' : 'Cancel booking'} subtitle={item.name} onClose={onClose}
        onSave={form => save('cancel_booking', { ...form, booking_id: item.id, refund_paise: paise(form.refund || '0'), retain_paise: paise(form.retain || '0') })}>
        <Notice>{money(item.held_paise)} advance held. Any unsettled amount stays a liability.</Notice>
        <AmountField name="refund" label="Actual refund (₹)" defaultValue="0" onChange={event => setRefund(Number(event.target.value) > 0)} />
        {refund && <ReceiptFields today={today} dateName="refund_on" label="Actual refund date" referenceLabel="Refund reference" />}
        <AmountField name="retain" label="Approved amount retained (₹)" defaultValue="0" />
        <Field label="Reason for cancellation or settlement" name="reason" type="textarea" />
      </ActionSheet>
    );
  }
  if (kind === 'room') {
    return (
      <ActionSheet title="Add room" subtitle={property.name} onClose={onClose}
        onSave={form => save('room', { ...form, property_id: property.id })}>
        <Field label="Room number" name="room_number" />
        <Field label="Rentable beds" name="beds" type="number" min="1" max="20" defaultValue="4" />
      </ActionSheet>
    );
  }
  if (kind === 'details') {
    return (
      <ActionSheet title="Edit tenant contact" subtitle={item.name} onClose={onClose}
        onSave={form => save('resident_details',{ ...form, occupancy_id:item.id })}>
        <Field label="Name" name="name" defaultValue={item.name} />
        <Field label="Mobile number" name="phone" type="tel" defaultValue={item.phone} />
        <Field label="Emergency contact" name="emergency_contact" required={false} type="tel" defaultValue={item.emergency_contact ?? ''} />
        <Field label="Employer or company" name="employer" required={false} defaultValue={item.employer ?? ''} />
      </ActionSheet>
    );
  }
  if (kind === 'notice' || kind === 'clear_notice') {
    return (
      <ActionSheet title={kind === 'notice' ? 'Record move-out notice' : 'Cancel notice'} subtitle={item.name} onClose={onClose}
        onSave={form => save(kind, { ...form, occupancy_id:item.id })}>
        {kind === 'notice' ? <>
          <Field label="Notice received on" name="given_on" type="date" defaultValue={item.notice_given_on ?? today} max={today} />
          <Field label="Planned move-out" name="planned_on" type="date" defaultValue={item.planned_departure ?? ''} />
          <Field label="Notice channel" name="channel" defaultValue={item.notice_channel ?? 'verbal'} options={[
            { value:'verbal',label:'Verbal' },{ value:'whatsapp',label:'WhatsApp' },{ value:'other',label:'Other' },
          ]} />
        </> : <Notice>The resident will stay assigned to this bed.</Notice>}
      </ActionSheet>
    );
  }
  if (kind === 'depart') {
    return (
      <ActionSheet title="Confirm physical move-out" subtitle={item.name} onClose={onClose} submitLabel="Confirm move-out"
        onSave={form => save('depart', { ...form, occupancy_id:item.id })}>
        <Notice>Use the date the resident left. Rent arrears stay open and the deposit is settled separately.</Notice>
        <Field label="Actual departure date" name="left_on" type="date" defaultValue={today} max={today} />
      </ActionSheet>
    );
  }
  if (kind === 'deposit') {
    return (
      <ActionSheet title="Settle deposit" subtitle={`${item.name} · ${money(item.deposit_paise)} held`} onClose={onClose}
        onSave={form => save('deposit_settlement', { ...form, occupancy_id:item.id, amount_paise:paise(form.amount) })}>
        <Field label="Deposit decision" name="outcome" options={[{ value:'return',label:'Return amount' },{ value:'retain',label:'Approve retention' }]}
          onChange={event => setReturned(event.target.value === 'return')} />
        <AmountField defaultValue={Number(item.deposit_paise) / 100} />
        {returned ? <ReceiptFields today={today} dateName="settled_on" label="Actual refund date" referenceLabel="Refund reference" />
          : <Field label="Decision date" name="settled_on" type="date" defaultValue={today} max={today} />}
        <Field label="Reason or approved exception" name="reason" type="textarea" />
      </ActionSheet>
    );
  }
  const vacant = data.rooms.flatMap(room => room.beds.filter(bed => bed.status === 'available')
    .map(bed => ({ value:bed.id, label:bedLabel(room,bed) })));
  return (
    <ActionSheet title="Move resident to another bed" subtitle={item.name} onClose={onClose}
      onSave={form => save('move_bed',{ ...form, occupancy_id:item.id })}>
      <Field label="Available bed" name="bed_id" options={[{ value:'',label:'Choose a bed' },...vacant]} />
      <Field label="Actual bed move date" name="moved_on" type="date" defaultValue={today} max={today} />
    </ActionSheet>
  );
}

export function UpcomingStays({ data, showAction }) {
  const arrivals = data.bookings.filter(item => item.status === 'pending' && item.expected_join_date && daysBetween(data.today,item.expected_join_date) <= 2);
  const departures = data.stays.filter(item => item.status === 'active' && item.planned_departure && daysBetween(data.today,item.planned_departure) <= 2);
  return (
    <div className="space-y-1.5">
      <h2 className="px-1 text-sm font-semibold text-slate2">Arrivals and departures</h2>
      <Card className="divide-y divide-border">
        {[...arrivals.map(item => ({ item, type: 'booking' })), ...departures.map(item => ({ item,type:'resident' }))].map(({ item,type }) => (
          <button key={item.id} className="flex min-h-12 w-full items-center gap-2 px-4 py-3 text-left text-sm hover:bg-mist" type="button" onClick={() => showAction(type,item)}>
            {type === 'booking' ? <BedDouble className="h-4 w-4 shrink-0 text-slate2" /> : <CalendarDays className="h-4 w-4 shrink-0 text-slate2" />}
            <span className="min-w-0 flex-1 truncate font-semibold">{item.name}</span>
            <span className="text-xs text-slate2">{type === 'booking' ? 'Expected arrival' : 'Confirm departure'}</span>
          </button>
        ))}
        {!arrivals.length && !departures.length && <p className="p-4 text-sm text-slate2">Nothing due in the next two days.</p>}
      </Card>
    </div>
  );
}
