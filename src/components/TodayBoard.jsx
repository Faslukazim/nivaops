import { useEffect, useRef, useState } from 'react';
import { CalendarDays, DoorOpen, ChevronRight, IndianRupee } from 'lucide-react';
import { fmt } from './ui';
import { fetchRoomsWithOccupants } from '../services/propertyService';
import { ensurePaymentRecords, fetchPaymentRecords } from '../services/paymentService';
import { computeRecordStatus, STATUS } from '../utils/paymentStatus';
import { kolkataToday } from '../utils/upcomingBills';

const BED_STATES = [
  { key: 'paid', label: 'Paid', cell: 'bed-paid' },
  { key: 'due', label: 'Due soon', cell: 'bg-due' },
  { key: 'late', label: 'Overdue', cell: 'bg-late' },
  { key: 'ok', label: 'Not due yet', cell: 'bg-settled' },
  { key: 'pending', label: 'Rent status not loaded', cell: 'bg-settled' },
  { key: 'book', label: 'Booked', cell: 'bed-booked' },
  { key: 'empty', label: 'Empty', cell: 'border border-ink/30 bg-white' },
];
const CELL = Object.fromEntries(BED_STATES.map(s => [s.key, s.cell]));
const FLOOR_ORDER = { FO: 0, T: 1, S: 2, F: 3, G: 4 };
const STAYB_PROPERTY = 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c';
function roomFloor(propertyId, number) {
  if (propertyId === STAYB_PROPERTY) {
    if (/^(1[6-9]|20)$/.test(number)) return 'S';
    if (/^1[1-5]$/.test(number)) return 'F';
    if (String(number) === '10') return 'G';
  }
  return String(number).match(/^([A-Za-z]+)\d/)?.[1].toUpperCase() ?? '';
}
const floorRank = floor => FLOOR_ORDER[floor] ?? (floor ? 50 + floor.charCodeAt(0) : 99);
const roomRank = roomNumber => parseInt(String(roomNumber).replace(/^\D+/, ''), 10) || 0;

// Start the scoped room read in App as soon as properties are known. It does
// not wait for the tenant directory or re-fetch when rent snapshots change.
export function useTodayRooms({ properties, active, roomsVersion }) {
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  const ids = properties.map(p => p.id).join(',');
  useEffect(() => {
    if (!active || !ids) return;
    let current = true;
    setSnapshot(previous => previous?.ids === ids && !previous.error ? previous : null);
    Promise.all(ids.split(',').map(async id => ({
      id, rooms: await fetchRoomsWithOccupants(id, { includePayments: false }), records: [],
    }))).then(groups => {
      if (current) setSnapshot({ ids, groups });
    }).catch(() => { if (current) setSnapshot({ ids, error: true }); });
    return () => { current = false; };
  }, [active, ids, roomsVersion, retry]);
  return { snapshot: snapshot?.ids === ids ? snapshot : null, retry: () => setRetry(n => n + 1) };
}

function useTodayRent({ rooms, active, refreshKey, ym }) {
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active || !rooms?.groups) return;
    let current = true;
    Promise.all(rooms.groups.map(async group => {
      await ensurePaymentRecords(group.id, ym);
      return { ...group, records: await fetchPaymentRecords(group.id, ym) };
    })).then(groups => {
      if (current) setSnapshot({ rooms, refreshKey, ym, groups, retry, status: 'ready' });
    }).catch(() => {
      if (current) setSnapshot({ rooms, refreshKey, ym, retry, status: 'error' });
    });
    return () => { current = false; };
  }, [active, rooms, refreshKey, ym, retry]);
  const value = snapshot?.rooms === rooms && snapshot?.refreshKey === refreshKey
    && snapshot?.ym === ym && snapshot?.retry === retry ? snapshot : null;
  return { value, retry: () => setRetry(n => n + 1) };
}

export function buildModel(data, tenants, properties, ym) {
  const tenantByBed = new Map(tenants.filter(t => t.bedId).map(t => [t.bedId, t]));
  const records = data.groups.flatMap(g => g.records);
  const recordByTenant = new Map(records.map(r => [r.tenantId, r]));
  const stateOf = bed => {
    const tenant = tenantByBed.get(bed.id);
    const tenantId = tenant?.id ?? bed.occupancy?.tenant?.id;
    if (!tenantId && bed.status !== 'occupied') return bed.status === 'reserved' ? 'book' : 'empty';
    if (data.rentStatus && data.rentStatus !== 'ready') return 'pending';
    const record = recordByTenant.get(tenantId);
    if (!record) return 'ok';
    const status = computeRecordStatus(record, ym);
    if (status === STATUS.PAID) return 'paid';
    if (status === STATUS.OVERDUE) return 'late';
    if (status === STATUS.DUE_TODAY || status === STATUS.DUE_SOON) return 'due';
    return 'ok';
  };
  const props = data.groups.map(group => {
    const floors = new Map();
    const floorOf = number => roomFloor(group.id, number);
    const rooms = [...group.rooms].sort((a, b) =>
      floorRank(floorOf(a.room_number)) - floorRank(floorOf(b.room_number)) || roomRank(a.room_number) - roomRank(b.room_number));
    for (const room of rooms) {
      const floor = floorOf(room.room_number);
      const beds = [...(room.beds ?? [])]
        .sort((a, b) => Number(a.bed_number) - Number(b.bed_number))
        .map(bed => {
          const notice=bed.occupancy?.notice_end_date || tenantByBed.get(bed.id)?.noticeEndDate;
          const future=Boolean(notice && bed.booking);
          const state=stateOf(bed);
          const title=[`Room ${room.room_number} · Bed ${bed.bed_number}`,BED_STATES.find(s=>s.key===state).label,
            notice && 'Vacating '+notice,future && 'Booked from '+bed.booking.expected_join_date].filter(Boolean).join(' · ');
          return {
            id: bed.id, number: bed.bed_number, title, state, notice, future,
            resident: bed.occupancy?.tenant?.name, booking: bed.booking,
          };
        });
      if (!floors.has(floor)) floors.set(floor, []);
      floors.get(floor).push({ id: room.id, number: room.room_number, beds });
    }
    return { id: group.id, name: properties.find(p => p.id === group.id)?.name ?? 'Property', floors: [...floors.entries()] };
  });
  const expected = records.reduce((s, r) => s + (r.status === 'paid' ? Number(r.amountCollected ?? r.amount) : Number(r.amount || 0)), 0);
  const collected = records.filter(r => r.status === 'paid').reduce((s, r) => s + Number(r.amountCollected ?? r.amount ?? 0), 0);
  return { props, expected, collected, paidCount: records.filter(r => r.status === 'paid').length, recordCount: records.length };
}

const countStates = props => {
  const counts = Object.fromEntries(BED_STATES.map(s => [s.key, 0]));
  for (const p of props) for (const [, rooms] of p.floors) for (const room of rooms) for (const bed of room.beds) counts[bed.state]++;
  return counts;
};

function BedMap({ property, showName, onRooms, onRoom }) {
  return (
    <div className="grid gap-2">
      {showName && (
        <button type="button" onClick={() => onRooms(property.id)}
          className="mt-2 flex min-h-9 items-center gap-1 self-start text-xs font-semibold text-slate2 hover:text-ink">
          {property.name}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {property.floors.map(([floor, rooms]) => (
        <div key={floor || 'other'} className="grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-1 sm:gap-3">
          <span className="font-display text-[11px] font-semibold text-slate2">{property.id === STAYB_PROPERTY ? null : floor}</span>
          <div className="flex flex-wrap gap-x-1 sm:gap-1.5">
            {rooms.map(room => (
              <button key={room.id} type="button" onClick={() => onRoom(room.id)}
                aria-label={property.name + ' room ' + room.number + ', view beds'}
                title={room.beds.map(b => b.title).join('\n')}
                className="flex min-h-11 w-10 items-center justify-center rounded-lg focus-visible:outline-tint sm:min-h-0">
                <span className="grid grid-cols-2 gap-1 rounded-[7px] border border-ink/[0.07] bg-ink/[0.03] p-1 hover:border-tint/50">
                  {room.beds.map(bed => (
                    <i key={bed.id} aria-hidden="true" title={bed.title}
                      className={`today-bed block h-[10px] w-[13px] rounded-[3px] ${CELL[bed.state]} ${bed.notice ? 'bed-on-notice' : ''} ${bed.future ? 'has-next-booking' : ''}`} />
                  ))}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function RentMeter({ model, month, onOpenRent }) {
  const { expected, collected, paidCount, recordCount } = model;
  const pct = expected ? Math.min(100, Math.round(collected / expected * 100)) : 0;
  const lit = Math.round(24 * pct / 100);
  return (
    <button type="button" onClick={onOpenRent}
      className="block w-full rounded-[18px] bg-white p-4 text-left shadow-card transition-transform active:scale-[0.99]">
      <span className="flex items-center gap-1.5 text-[15px] font-semibold text-tint">
        <IndianRupee className="h-4 w-4" aria-hidden="true" />{month} rent
        <span className="ml-auto flex items-center gap-1 text-sm font-normal text-slate2">{pct}%<ChevronRight className="h-4 w-4" aria-hidden="true" /></span>
      </span>
      <span className="mt-3 block font-display text-[30px] font-semibold leading-none tracking-tight tabular-nums text-ink">
        {fmt(collected)}<span className="ml-1.5 font-sans text-[15px] font-medium tracking-normal text-slate2">of {fmt(expected)} paid</span>
      </span>
      <span className="mt-3.5 grid h-[22px] grid-cols-[repeat(24,minmax(0,1fr))] gap-[3px]" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} className={`rounded-[3px] ${i < lit ? 'bg-paid' : 'bg-surface'} ${i === lit - 1 ? 'today-meter-tip' : ''}`} />
        ))}
      </span>
      <span className="mt-1.5 flex justify-between text-xs text-slate2">
        <span>{paidCount} of {recordCount} paid</span>
        <span>{fmt(Math.max(0, expected - collected))} still to collect</span>
      </span>
    </button>
  );
}

export function TodayBoard({ properties, tenants, active, refreshKey, roomRead, onRooms, onBooked, onOpenRent, afterGrid }) {
  const ym = kolkataToday().slice(0, 7);
  const rooms = roomRead.snapshot;
  const rent = useTodayRent({ rooms, active, refreshKey, ym });
  if (!properties.length) return afterGrid ?? null;
  if (!rooms || rooms.error) {
    return (
      <>
      <section className="today-deck rounded-[22px] p-5">
        {rooms?.error
          ? <p role="alert" className="text-sm text-slate2">Could not load beds. <button type="button" onClick={roomRead.retry} className="font-semibold text-tint underline">Retry</button></p>
          : <div role="status" className="space-y-3 text-sm text-slate2">
              <p>Loading room grid…</p>
              <div aria-hidden="true" className="grid max-w-52 grid-cols-5 gap-2">
                {Array.from({ length: 10 }, (_, i) => <span key={i} className="h-6 rounded-md bg-ink/[0.06]" />)}
              </div>
            </div>}
      </section>
      {afterGrid}
      </>
    );
  }
  const month = new Date(ym + '-02').toLocaleDateString('en-IN', { month: 'long' });
  const rentStatus = rent.value?.status ?? 'loading';
  const data = { groups: rent.value?.groups ?? rooms.groups, rentStatus };
  return <TodayBoardView model={buildModel(data, tenants, properties, ym)} month={month} onBooked={onBooked} onRooms={onRooms}
    onOpenRent={onOpenRent} afterGrid={afterGrid} rentStatus={rentStatus} onRentRetry={rent.retry} />;
}

const shortDate = value => value && new Date(value + 'T12:00:00').toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric',
});

function BedDetails({ title, rows, onClose, onBooked, onRoom, onOpenRoom }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} onCancel={onClose}
      onClick={e => { if (e.target === dialog.current) onClose(); }}
      className="m-auto max-h-[80dvh] w-[92vw] max-w-md overflow-y-auto overscroll-contain rounded-[22px] bg-white p-0 text-ink shadow-xl backdrop:bg-ink/35">
      <div className="px-4 pb-3">
        <div className="sticky top-0 flex items-center justify-between gap-2 bg-white py-2">
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm font-semibold text-tint">Close</button>
        </div>
        {rows.map(({property, room, bed}) => (
          <div key={bed.id} className="border-t border-border py-3 text-sm">
            <p className="font-semibold">{property.name} · Room {room.number} · Bed {bed.number}</p>
            <p className="mt-1 text-slate2">{[bed.resident, BED_STATES.find(s => s.key === bed.state).label].filter(Boolean).join(' · ')}</p>
            {bed.notice && <p className="mt-1 text-departure">Vacating {shortDate(bed.notice)}</p>}
            {bed.booking && <p className="mt-1 text-reservation">{bed.booking.name || 'Booked'} · Joining {shortDate(bed.booking.expected_join_date)}</p>}
            <div className="flex gap-5 font-semibold text-tint">
              {onRoom && <button type="button" className="min-h-11" onClick={() => onRoom(room.id)}>View room</button>}
              {bed.booking && onBooked && <button type="button" className="min-h-11" onClick={() => {
                onClose();
                onBooked({ ...bed.booking, property_id: property.id, room_id: room.id, bed_id: bed.id });
              }}>Open booking</button>}
            </div>
          </div>
        ))}
        {onOpenRoom && <div className="border-t border-border pt-3">
          <button type="button" onClick={() => { onClose(); onOpenRoom(); }}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-tint text-sm font-semibold text-white">
            Open room <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>}
      </div>
    </dialog>
  );
}

export function TodayBoardView({ model, month, onRooms, onBooked, onOpenRent, rentStatus = 'ready', onRentRetry, afterGrid }) {
  const [shown, setShown] = useState('all');
  const visible = shown === 'all' ? model.props : model.props.filter(p => p.id === shown);
  const counts = countStates(visible);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const [panel, setPanel] = useState(null);
  const beds = visible.flatMap(property => property.floors.flatMap(([, rooms]) =>
    rooms.flatMap(room => room.beds.map(bed => ({ property, room, bed })))));
  const notices = beds.filter(x => x.bed.notice);
  const overlap = notices.filter(x => x.bed.future);
  counts.book += overlap.length;
  const openRoom = roomId => setPanel({ roomId });
  const dateFor = x => panel?.key === 'book' ? x.bed.booking?.expected_join_date : x.bed.notice;
  const rows = !panel ? [] : panel.roomId
    ? beds.filter(x => x.room.id === panel.roomId)
    : beds.filter(x => panel.key === 'book' ? x.bed.booking : x.bed.notice)
      .sort((a, b) => (dateFor(a) || '').localeCompare(dateFor(b) || ''));
  const staying = counts.paid + counts.due + counts.late + counts.ok + counts.pending;
  const many = model.props.length > 1;
  return (
    <>
      <section className="today-deck rounded-[22px] p-4 sm:p-5"
        aria-label={`${staying} of ${total} beds occupied, ${counts.empty} empty, ${counts.book} booked`}>
        <p className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">
          {staying}<span className="ml-2 font-sans text-[17px] font-medium tracking-normal text-slate2">staying tonight</span>
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-sm text-slate2"><span>
          <b className="font-semibold text-ink">{counts.empty} available</b> of {total} beds</span>
        {(counts.book > 0 || notices.length > 0) && (
          <div className="flex flex-wrap gap-x-1 text-xs font-semibold min-[390px]:gap-x-2 min-[390px]:text-[13px]">
            {counts.book > 0 && <button type="button" className="flex min-h-11 items-center text-reservation" aria-label={counts.book + (counts.book === 1 ? " upcoming booking" : " upcoming bookings")} onClick={() => setPanel({key:'book'})}>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-reservation/10 px-2 min-[390px]:px-2.5 py-1.5">
                <CalendarDays size={15} aria-hidden="true" /><b className="text-sm tabular-nums">{counts.book}</b> <span><span className="hidden min-[390px]:inline">upcoming </span>{counts.book === 1 ? 'booking' : 'bookings'}</span> <ChevronRight className="hidden min-[390px]:block" size={13} aria-hidden="true"/>
              </span>
            </button>}
            {notices.length > 0 && <button type="button" className="flex min-h-11 items-center text-departure" onClick={() => setPanel({key:'notice'})}>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2 min-[390px]:px-2.5 py-1.5">
                <DoorOpen size={15} aria-hidden="true" /><b className="text-sm tabular-nums">{notices.length}</b> vacating <ChevronRight className="hidden min-[390px]:block" size={13} aria-hidden="true"/>
              </span>
            </button>}
          </div>
        )}
        </div>
        {panel && <BedDetails key={panel.roomId || panel.key} rows={rows}
          title={panel.roomId ? 'Room ' + (rows[0]?.room.number ?? '') : panel.key === 'book' ? 'Upcoming bookings' : 'Upcoming departures'}
          onRoom={panel.roomId ? null : openRoom}
          onOpenRoom={panel.roomId && rows[0] && onRooms ? () => onRooms(rows[0].property.id, panel.roomId) : undefined}
          onBooked={onBooked} onClose={() => setPanel(null)} />}
        {many && (
          <div className="mt-4 flex gap-0.5 rounded-[10px] bg-ink/[0.06] p-0.5" role="group" aria-label="Filter the room map by property">
            {[{ id: 'all', name: 'All' }, ...model.props].map(p => (
              <button key={p.id} type="button" aria-pressed={shown === p.id} onClick={() => setShown(p.id)}
                className={`min-h-9 flex-1 truncate rounded-lg px-2 text-sm font-semibold transition-colors ${shown === p.id ? 'bg-white text-ink shadow-sm' : 'text-slate2 hover:text-ink'}`}>
                {p.name}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 grid gap-1">
          {visible.map(p => <BedMap key={p.id} property={p} showName={many && shown === 'all'} onRooms={onRooms} onRoom={openRoom} />)}
        </div>
        {total === 0 && <p className="mt-3 text-sm text-slate2">No rooms set up yet.</p>}
        <div className="mt-4 grid grid-cols-2 items-center gap-x-4 gap-y-1 sm:flex sm:flex-wrap border-t border-ink/[0.08] pt-3.5 text-[13px] text-slate2">
          {BED_STATES.filter(s => counts[s.key] || ['paid', 'empty'].includes(s.key)).map(s => s.key === 'book' ? (
            <button key={s.key} type="button" onClick={() => setPanel({key:'book'})}
              className="flex min-h-11 items-center gap-1.5 font-semibold text-reservation">
              <i aria-hidden="true" className={`block h-2 w-3 rounded-[2px] ${s.cell}`} />
              Booked <b className="tabular-nums">{counts.book}</b><ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <span key={s.key} className="flex items-center gap-1.5">
              <i className={`block h-2 w-3 rounded-[2px] ${s.cell}`} aria-hidden="true" />{s.label}
              <b className="font-display font-bold tabular-nums text-ink">{counts[s.key]}</b>
            </span>
          ))}
          {notices.length>0 && <button type="button" onClick={() => setPanel({key:'notice'})} className="flex min-h-11 items-center gap-1.5 font-semibold text-departure"><i className="bed-on-notice block h-[10px] w-[13px] rounded-[3px] bg-stone-200"/>Vacating <b>{notices.length}</b><ChevronRight size={14}/></button>}
        </div>
        {(!many || shown !== 'all') && (
          <button type="button" onClick={() => onRooms(shown === 'all' ? model.props[0]?.id : shown)}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1 rounded-xl bg-ink/[0.05] text-sm font-semibold text-ink hover:bg-ink/[0.08]">
            Open rooms<ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </section>
      {afterGrid}
      {rentStatus === 'ready' ? <RentMeter model={model} month={month} onOpenRent={onOpenRent} /> :
        <section className="rounded-[18px] bg-white p-4 text-sm text-slate2 shadow-card">
          <p role={rentStatus === 'error' ? 'alert' : 'status'}>
            {rentStatus === 'error' ? <>Could not refresh rent totals. <button type="button" onClick={onRentRetry} className="font-semibold text-tint underline">Retry</button></>
              : 'Checking rent totals…'}
          </p>
        </section>}
    </>
  );
}
