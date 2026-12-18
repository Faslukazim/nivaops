import { useEffect, useState } from 'react';
import { ChevronRight, IndianRupee } from 'lucide-react';
import { fmt } from './ui';
import { fetchRoomsWithBeds } from '../services/propertyService';
import { ensurePaymentRecords, fetchPaymentRecords } from '../services/paymentService';
import { computeRecordStatus, STATUS } from '../utils/paymentStatus';
import { kolkataToday } from '../utils/upcomingBills';

const BED_STATES = [
  { key: 'paid', label: 'Paid', cell: 'bg-paid' },
  { key: 'due', label: 'Due soon', cell: 'bg-due' },
  { key: 'late', label: 'Overdue', cell: 'bg-late' },
  { key: 'ok', label: 'Not due yet', cell: 'bg-settled' },
  { key: 'book', label: 'Booked', cell: 'border-[1.5px] border-dashed border-booked' },
  { key: 'empty', label: 'Empty', cell: 'border-[1.5px] border-ink/25' },
];
const CELL = Object.fromEntries(BED_STATES.map(s => [s.key, s.cell]));
const FLOOR_ORDER = { G: 0, F: 1, S: 2, T: 3, FO: 4 };
const floorOf = roomNumber => String(roomNumber).match(/^([A-Za-z]+)\d/)?.[1].toUpperCase() ?? '';
const floorRank = floor => FLOOR_ORDER[floor] ?? (floor ? 50 + floor.charCodeAt(0) : 99);
const roomRank = roomNumber => parseInt(String(roomNumber).replace(/^\D+/, ''), 10) || 0;

function useTodayData({ properties, active, refreshKey, roomsVersion }) {
  const [snapshot, setSnapshot] = useState(null);
  const [retry, setRetry] = useState(0);
  const ym = kolkataToday().slice(0, 7);
  const ids = properties.map(p => p.id).join(',');
  useEffect(() => {
    if (!active || !ids) return;
    let current = true;
    Promise.all(ids.split(',').map(async id => {
      await ensurePaymentRecords(id, ym);
      const [rooms, records] = await Promise.all([fetchRoomsWithBeds(id), fetchPaymentRecords(id, ym)]);
      return { id, rooms, records };
    }))
      .then(groups => { if (current) setSnapshot({ ids, ym, groups }); })
      .catch(() => { if (current) setSnapshot({ ids, ym, error: true }); });
    return () => { current = false; };
  }, [active, ids, ym, refreshKey, roomsVersion, retry]);
  const data = snapshot?.ids === ids && snapshot?.ym === ym ? snapshot : null;
  return { data, ym, retry: () => setRetry(v => v + 1) };
}

export function buildModel(data, tenants, properties, ym) {
  const tenantByBed = new Map(tenants.filter(t => t.bedId).map(t => [t.bedId, t]));
  const records = data.groups.flatMap(g => g.records);
  const recordByTenant = new Map(records.map(r => [r.tenantId, r]));
  const stateOf = bed => {
    const tenant = tenantByBed.get(bed.id);
    if (!tenant) return bed.status === 'reserved' ? 'book' : bed.status === 'occupied' ? 'ok' : 'empty';
    const record = recordByTenant.get(tenant.id);
    if (!record) return 'ok';
    const status = computeRecordStatus(record, ym);
    if (status === STATUS.PAID) return 'paid';
    if (status === STATUS.OVERDUE) return 'late';
    if (status === STATUS.DUE_TODAY || status === STATUS.DUE_SOON) return 'due';
    return 'ok';
  };
  const props = data.groups.map(group => {
    const floors = new Map();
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
          return {id:bed.id,title,state,notice,future};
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

function BedMap({ property, showName, onRooms, onBooked }) {
  return (
    <div className="grid gap-2">
      {showName && (
        <button type="button" onClick={() => onRooms(property.id)}
          className="mt-2 flex min-h-9 items-center gap-1 self-start text-xs font-semibold text-slate2 hover:text-ink">
          {property.name}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {property.floors.map(([floor, rooms]) => (
        <div key={floor || 'other'} className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-2">
          <span className="font-display text-[11px] font-semibold text-slate2">{floor}</span>
          <div className="flex flex-wrap gap-1.5">
            {rooms.map(room => (
              <div key={room.id} title={`Room ${room.number}`}
                className="grid grid-cols-[repeat(2,13px)] gap-[3px] rounded-[7px] border border-ink/[0.07] bg-ink/[0.03] p-1">
                {room.beds.map(bed => {
                  const booked=bed.state==='book'||bed.future;
                  const className=`today-bed block h-[9px] w-[13px] rounded-[3px] ${CELL[bed.state]}`;
                  const style={boxShadow:bed.notice?'inset 0 -3px #8036d8, inset 0 -4px #ffffffbf':undefined,
                    outline:bed.future?'1.5px solid #2563eb':undefined};
                  return booked && onBooked ? <button key={bed.id} type="button" title={bed.title}
                    aria-label={'Open booking for '+bed.title} onClick={()=>onBooked(property.id,bed.id)} className={className} style={style}/>
                    : <i key={bed.id} title={bed.title} role="img" aria-label={bed.title} className={className} style={style}/>;
                })}
              </div>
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

export function TodayBoard({ properties, tenants, active, refreshKey, roomsVersion, onRooms, onBooked, onOpenRent }) {
  const { data, ym, retry } = useTodayData({ properties, active, refreshKey, roomsVersion });
  if (!properties.length) return null;
  if (!data || data.error) {
    return (
      <section className="today-deck rounded-[22px] p-5">
        {data?.error
          ? <p role="alert" className="text-sm text-slate2">Could not load beds. <button type="button" onClick={retry} className="font-semibold text-tint underline">Retry</button></p>
          : <p role="status" className="text-sm text-slate2">Loading beds…</p>}
      </section>
    );
  }
  const month = new Date(ym + '-02').toLocaleDateString('en-IN', { month: 'long' });
  return <TodayBoardView model={buildModel(data, tenants, properties, ym)} month={month} onBooked={onBooked} onRooms={onRooms} onOpenRent={onOpenRent} />;
}

export function TodayBoardView({ model, month, onRooms, onBooked, onOpenRent }) {
  const [shown, setShown] = useState('all');
  const visible = shown === 'all' ? model.props : model.props.filter(p => p.id === shown);
  const counts = countStates(visible);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const notices=visible.flatMap(p=>p.floors.flatMap(([,rooms])=>rooms.flatMap(r=>r.beds.filter(b=>b.notice))));
  counts.book+=notices.filter(b=>b.future && b.state!=='book').length;
  const staying = counts.paid + counts.due + counts.late + counts.ok;
  const many = model.props.length > 1;
  return (
    <>
      <section className="today-deck rounded-[22px] p-4 sm:p-5"
        aria-label={`${staying} of ${total} beds occupied, ${counts.empty} empty, ${counts.book} booked`}>
        <p className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">
          {staying}<span className="ml-2 font-sans text-[17px] font-medium tracking-normal text-slate2">staying tonight</span>
        </p>
        <p className="mt-1.5 text-sm text-slate2">
          <b className="font-semibold text-ink">{counts.empty} available</b> of {total}{counts.book ? ` · ${counts.book} already booked` : ''}
          {notices.length>0 && ` · ${notices.length} on notice`}
        </p>
        {many && (
          <div className="mt-4 flex gap-0.5 rounded-[10px] bg-ink/[0.06] p-0.5" role="group" aria-label="Show property">
            {[{ id: 'all', name: 'All' }, ...model.props].map(p => (
              <button key={p.id} type="button" aria-pressed={shown === p.id} onClick={() => setShown(p.id)}
                className={`min-h-9 flex-1 truncate rounded-lg px-2 text-sm font-semibold transition-colors ${shown === p.id ? 'bg-white text-ink shadow-sm' : 'text-slate2 hover:text-ink'}`}>
                {p.name}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 grid gap-1">
          {visible.map(p => <BedMap key={p.id} property={p} showName={many && shown === 'all'} onRooms={onRooms} onBooked={onBooked} />)}
        </div>
        {total === 0 && <p className="mt-3 text-sm text-slate2">No rooms set up yet.</p>}
        <div className="mt-4 flex flex-wrap gap-x-3.5 gap-y-2 border-t border-ink/[0.08] pt-3.5 text-[13px] text-slate2">
          {BED_STATES.filter(s => counts[s.key] || ['paid', 'empty'].includes(s.key)).map(s => s.key === 'book' && onBooked ? (
            <button key={s.key} type="button" onClick={() => onBooked(shown)}
              className="flex min-h-9 items-center gap-1.5 font-semibold text-tint">
              <i aria-hidden="true" className={`block h-2 w-3 rounded-[2px] ${s.cell}`} />
              Booked {counts.book}<ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <span key={s.key} className="flex items-center gap-1.5">
              <i className={`block h-2 w-3 rounded-[2px] ${s.cell}`} aria-hidden="true" />{s.label}
              <b className="font-display font-semibold tabular-nums text-ink">{counts[s.key]}</b>
            </span>
          ))}
          {notices.length>0 && <span className="flex items-center gap-1.5"><i className="h-[3px] w-3 rounded bg-[#8036d8]"/>Vacating <b>{notices.length}</b></span>}
        </div>
        {(!many || shown !== 'all') && (
          <button type="button" onClick={() => onRooms(shown === 'all' ? model.props[0]?.id : shown)}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-1 rounded-xl bg-ink/[0.05] text-sm font-semibold text-ink hover:bg-ink/[0.08]">
            Open rooms<ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </section>
      <RentMeter model={model} month={month} onOpenRent={onOpenRent} />
    </>
  );
}
