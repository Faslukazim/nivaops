import ShortStayRelocation from './ShortStayRelocation';
import { supabase } from '../lib/supabase';
import { supportsStayBEnquiries } from '../utils/enquiryMatches';
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, DoorOpen, ChevronRight, IndianRupee, Ellipsis, X } from 'lucide-react';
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
  { key: 'short', label: 'Short stay', cell: 'bg-blue-500' },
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
    if (bed.shortStay) return 'short';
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
          const future=Boolean((notice || bed.shortStay) && bed.booking);
          const state=stateOf(bed);
          const title=[`Room ${room.room_number} · Bed ${bed.bed_number}`,BED_STATES.find(s=>s.key===state).label,
            notice && 'Vacating '+notice,future && 'Booked from '+bed.booking.expected_join_date].filter(Boolean).join(' · ');
          return {
            id: bed.id, number: bed.bed_number, title, state, notice, future,
            resident: bed.shortStay?.guest_name ?? bed.occupancy?.tenant?.name,
            noticeResident: bed.occupancy?.tenant?.name?.trim() || tenantByBed.get(bed.id)?.name?.trim(), booking: bed.booking, shortStay: bed.shortStay, canStartShort:bed.status==='available'&&!bed.occupancy&&!bed.booking&&!bed.shortStay,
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

export function TodayBoard({ properties, tenants, active, refreshKey, roomRead, onRooms, onBooked,onBookNew, onOpenRent, afterGrid, canManageShort, onShortChanged,showRent=true }) {
  const ym = kolkataToday().slice(0, 7);
  const rooms = roomRead.snapshot;
  const rent = useTodayRent({ rooms, active:active&&showRent, refreshKey, ym });
  const [unassigned,setUnassigned]=useState([]),[unassignedError,setUnassignedError]=useState(false);
  const scopedIds=properties.filter(p=>supportsStayBEnquiries(p.id)).map(p=>p.id).join(',');
  useEffect(()=>{
    if(!active||!scopedIds||!supabase)return;
    let current=true;
    supabase.from('stayb_short_stays').select('id,guest_name,expected_checkout,property_id,bed_id,source_request_id,meal_included')
      .in('property_id',scopedIds.split(',')).is('checked_out_at',null).is('bed_id',null)
      .order('checked_in_at').then(({data,error})=>{if(current){setUnassignedError(!!error);if(!error)setUnassigned(data??[]);}})
      .catch(()=>{if(current)setUnassignedError(true);});
    return ()=>{current=false;};
  },[active,scopedIds,rooms,refreshKey]);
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
    onOpenRent={onOpenRent} onBookNew={onBookNew} unassigned={scopedIds?unassigned:[]} unassignedError={!!scopedIds&&unassignedError} afterGrid={afterGrid} canManageShort={canManageShort} onShortChanged={onShortChanged} rentStatus={rentStatus} onRentRetry={rent.retry} showRent={showRent} />;
}

function ShortStayActions({bed,onChanged}){
  const [editing,setEditing]=useState(false),[moving,setMoving]=useState(false);
  const [name,setName]=useState('');
  const [meal,setMeal]=useState(()=>bed.shortStay?.meal_included===true?'with':bed.shortStay?.meal_included===false?'without':'unknown');
  const [mealEditing,setMealEditing]=useState(false);
  const included=meal==='with'?true:meal==='without'?false:null;
  const [checkout,setCheckout]=useState(()=>{
    const d=new Date(kolkataToday()+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+1);
    return d.toISOString().slice(0,10)+'T11:00';
  });
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const attempt=useRef(null), posting=useRef(false);
  async function save(event){
    event?.preventDefault();
    if(posting.current)return;
    if(bed.shortStay&&!window.confirm('Confirm the short-stay guest has checked out?'))return;
    posting.current=true;setBusy(true);setError('');
    try{
      const key=JSON.stringify([name.trim(),checkout,included]);
      if(!attempt.current||attempt.current.key!==key)attempt.current={key,id:crypto.randomUUID()};
      const result=bed.shortStay
        ? await supabase.rpc('stayb_grid_short_checkout',{p_id:bed.shortStay.id})
        : await supabase.rpc('stayb_grid_short_checkin_with_meals',{p_id:attempt.current.id,p_bed:bed.id,p_name:name.trim(),p_checkout:checkout,p_included:included});
      if(result.error)throw result.error;
      onChanged();
    }catch(e){setError(e.message||'Could not save. Refresh and retry.')}
    finally{posting.current=false;setBusy(false)}
  }
  async function saveMeal(){
    if(posting.current)return;
    posting.current=true;setBusy(true);setError('');
    try{
      const result=await supabase.rpc('stayb_set_short_meal_plan',{p_id:bed.shortStay.id,p_included:included});
      if(result.error)throw result.error;
      onChanged();
    }catch(e){setError(e.message||'Could not save meal plan.');}
    finally{posting.current=false;setBusy(false);}
  }
  const mealSelector=<label className="text-xs font-medium">Meals<select value={meal} onChange={e=>setMeal(e.target.value)} className="mt-1 block w-full rounded-lg border border-border p-2 text-base"><option value="unknown">Not confirmed</option><option value="with">With food</option><option value="without">Without food</option></select></label>;
  return <div className="mt-1">
    {bed.shortStay?(moving?<ShortStayRelocation stay={bed.shortStay} fromBed={bed.id??null} onCancel={()=>setMoving(false)} onDone={onChanged}/>:
      <div className="flex flex-wrap items-center gap-x-4">
        <button type="button" disabled={busy} className="min-h-11 text-sm font-semibold text-tint" onClick={()=>setMoving(true)}>{bed.id?'Move short stay':'Assign bed'}</button>
        <button type="button" disabled={busy} onClick={save} className="min-h-11 text-sm font-semibold text-blue-700">Confirm checkout</button>
        {!bed.shortStay.source_request_id && <div className="basis-full">
          {!mealEditing?<button type="button" className="min-h-11 text-sm text-tint font-semibold" onClick={()=>setMealEditing(true)}>{bed.shortStay.meal_included===null?'Set meal plan':bed.shortStay.meal_included?'With food · Edit':'Without food · Edit'}</button>:<div className="space-y-2">{mealSelector}<p className="text-xs text-slate2">Kitchen count only. Payment stays unchanged.</p><button type="button" disabled={busy} className="min-h-11 font-semibold text-tint" onClick={saveMeal}>Save meal plan</button></div>}
        </div>}
      </div>):
      !editing?<button type="button" className="min-h-11 text-sm font-semibold text-blue-700" onClick={()=>setEditing(true)}>Start short stay</button>:
      <form onSubmit={save} className="grid gap-2 border-t border-border pt-2">
        <label className="text-xs font-medium">Guest name<input required minLength={2} maxLength={100} value={name} onChange={e=>setName(e.target.value)} className="mt-1 block w-full rounded-lg border border-border p-2 text-base"/></label>
        <label className="text-xs font-medium">Expected checkout (IST)<input type="datetime-local" required value={checkout} onChange={e=>setCheckout(e.target.value)} className="mt-1 block w-full min-w-0 max-w-full rounded-lg border border-border p-2 text-base"/></label>
        {mealSelector}
        <p className="text-xs text-slate2">Only for a guest checking in now. No payment is recorded here.</p>
        <div className="flex gap-3"><button disabled={busy} type="submit" className="min-h-11 font-semibold text-blue-700">{busy?'Saving…':'Confirm check-in'}</button><button type="button" disabled={busy} onClick={()=>setEditing(false)} className="min-h-11 text-slate2">Cancel</button></div>
      </form>}
    {error&&<p role="alert" className="text-sm text-coral">{error}</p>}
  </div>;
}

// Compact room rows: the property/room only appears once in a room sheet.
// A row opens its primary action, while other actions are intentionally disclosed.
const shortDay = value => {
  if(!value)return '';
  const date=value.slice(0,10);
  return new Date(date+'T12:00Z').toLocaleDateString('en-GB',{
    day:'numeric',month:'short',...(date.slice(0,4)!==kolkataToday().slice(0,4)?{year:'numeric'}:{}),timeZone:'UTC'
  });
};
const checkoutLabel = value => {
  if(!value)return 'Time not set';
  const [hour,minute]=value.slice(11,16).split(':').map(Number);
  const time=Number.isFinite(hour)?(hour%12||12)+(minute?':'+String(minute).padStart(2,'0'):'')+' '+(hour<12?'am':'pm'):'';
  return [shortDay(value),time].filter(Boolean).join(', ');
};

function BedDetails({ title, rows, roomScoped, noticeScoped, onClose, onBooked,onBookNew, onRoom, onOpenRoom, canManageShort, onShortChanged }) {
  const dialog = useRef(null);
  const heading=useRef(null);
  const [expanded,setExpanded]=useState(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    heading.current?.focus({preventScroll:true});
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} onCancel={onClose}
      onClick={e => { if (e.target === dialog.current) onClose(); }}
      className="m-auto max-h-[80dvh] w-[92vw] max-w-md overflow-y-auto overscroll-contain rounded-[22px] bg-white p-0 text-ink shadow-xl backdrop:bg-ink/35">
      <div className="px-4 pb-2">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-white py-3">
          <div className="min-w-0"><h2 ref={heading} tabIndex={-1} className="font-display text-lg font-bold outline-none">{title}</h2>
            {roomScoped&&rows[0]&&<p className="text-xs text-slate2">{rows[0].property.name}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Close" title="Close" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate2 hover:bg-mist focus-visible:outline-2 focus-visible:outline-tint"><X size={20} aria-hidden="true"/></button>
        </div>
        {!rows.length&&<p className="py-3 text-sm text-slate2">No beds in this list.</p>}
        <div className="divide-y divide-border">
        {rows.map(({property, room, bed}) => {
          const short=Boolean(bed.shortStay);
          const canShort=canManageShort&&supportsStayBEnquiries(property.id)&&(short||bed.canStartShort);
          const canBook=Boolean(onBookNew&&!bed.booking&&(bed.state==='empty'||short||(bed.notice&&bed.notice>=kolkataToday())));
          const openBooking=()=>{onClose();onBooked?.({...bed.booking,property_id:property.id,room_id:room.id,bed_id:bed.id});};
          const book=()=>{onClose();onBookNew?.({propertyId:property.id,roomId:room.id,bedId:bed.id,notice:bed.notice});};
          const toggle=()=>setExpanded(prev=>prev===bed.id?null:bed.id);
          const primary=short?(canShort||canBook||(bed.booking&&onBooked)||onRoom?toggle:null):bed.booking&&onBooked?openBooking:canBook?book:onRoom?()=>onRoom(room.id):null;
          const primaryName=short?'Actions':bed.booking&&onBooked?'Open booking':canBook?'Book bed':onRoom?'View room':'';
          const extras=!short&&(canShort||Boolean(onRoom&&(bed.booking||canBook)));
          const open=expanded===bed.id;
          const name=noticeScoped?(bed.noticeResident||'Tenant name unavailable'):bed.resident||bed.booking?.name||(bed.state==='empty'?'Vacant':BED_STATES.find(s=>s.key===bed.state)?.label||'Bed');
          const bookedDate=shortDay(bed.booking?.expected_join_date);
          const overlapping=short&&bed.booking&&(bed.booking.expected_join_date<=kolkataToday()||bed.booking.expected_join_date<=String(bed.shortStay.expected_checkout||'').slice(0,10));
          const meta=noticeScoped?'Vacating '+shortDay(bed.notice):short?'Short stay · Out '+checkoutLabel(bed.shortStay.expected_checkout):
            bed.booking&&!bed.resident?['Booked',bookedDate].filter(Boolean).join(' · '):
            bed.state==='empty'?'Available for monthly':bed.notice?'Vacating '+shortDay(bed.notice):BED_STATES.find(s=>s.key===bed.state)?.label;
          const Main=primary?'button':'div';
          return <div key={bed.id} className="py-2.5">
            <div className="flex min-w-0 items-start gap-2">
              {roomScoped&&<span className={'mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tabular-nums '+(short?'bg-blue-50 text-blue-700':'bg-mist text-slate2')} aria-label={'Bed '+bed.number}>{bed.number}</span>}
              <Main {...(primary?{type:'button',onClick:primary,'aria-label':primaryName+' · Bed '+bed.number+' · '+name,...(short?{'aria-expanded':open}:{})}:{})}
                className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 text-left">
                <div className="min-w-0 flex-1">
                  {!roomScoped&&!noticeScoped&&<p className="text-xs text-slate2">{property.name} · {room.number} · Bed {bed.number}</p>}
                  <p className="break-words text-sm font-semibold text-ink">{name}</p>
                  {noticeScoped&&<p className="mt-0.5 text-xs text-slate2">{property.name} · Room {room.number} · Bed {bed.number}</p>}
                  <p className={'mt-0.5 text-xs '+(noticeScoped?'text-departure':short?'text-blue-700':bed.booking&&!bed.resident?'text-reservation':bed.notice?'text-departure':'text-slate2')}>{meta}</p>
                  {bed.booking&&(bed.resident||noticeScoped)&&<p className="mt-1 break-words text-xs text-slate2"><span className="font-medium text-reservation">Next:</span> {bed.booking.name||'Booked'} · {bookedDate}</p>}
                  {overlapping&&<p className="mt-1 text-xs font-medium text-amber-800">Relocation required before monthly check-in</p>}
                </div>
                {primary&&(short?<Ellipsis size={19} aria-hidden="true" className="shrink-0 text-slate2"/>:<ChevronRight size={16} aria-hidden="true" className="shrink-0 text-slate2"/>)}
              </Main>
              {extras&&<button type="button" aria-label={'More actions for bed '+bed.number} aria-expanded={open} onClick={toggle}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-slate2"><Ellipsis size={18} aria-hidden="true"/></button>}
            </div>
            {open&&<div className={(roomScoped?'pl-11 ':'')+'mt-1.5 border-t border-border pt-2'}>
              {canShort&&<ShortStayActions bed={bed} onChanged={()=>{onClose();onShortChanged?.();}}/>}
              <div className="flex flex-wrap gap-x-4 text-sm font-semibold text-tint">
                {short&&canBook&&<button type="button" className="min-h-11" onClick={book}>Book bed</button>}
                {short&&bed.booking&&onBooked&&<button type="button" className="min-h-11" onClick={openBooking}>Open booking</button>}
                {onRoom&&(short||bed.booking||canBook)&&<button type="button" className="min-h-11" onClick={()=>onRoom(room.id)}>View room</button>}
              </div>
            </div>}
          </div>;
        })}
        </div>
        {onOpenRoom&&<div className="border-t border-border pt-1">
          <button type="button" onClick={()=>{onClose();onOpenRoom();}} className="flex min-h-11 w-full items-center justify-center gap-1 text-sm font-semibold text-tint">
            Open room <ChevronRight size={15} aria-hidden="true"/>
          </button>
        </div>}
      </div>
    </dialog>
  );
}

export function TodayBoardView({ model, month, onRooms, onBooked,onBookNew, unassigned=[],unassignedError=false,onOpenRent, rentStatus = 'ready', onRentRetry, afterGrid, canManageShort, onShortChanged,showRent=true }) {
  const [shown, setShown] = useState('all');
  const visible = shown === 'all' ? model.props : model.props.filter(p => p.id === shown);
  const counts = countStates(visible);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const [panel, setPanel] = useState(null);
  const beds = visible.flatMap(property => property.floors.flatMap(([, rooms]) =>
    rooms.flatMap(room => room.beds.map(bed => ({ property, room, bed })))));
  const notices = beds.filter(x => x.bed.notice);
  const monthlyVacancies=beds.filter(x=>!x.bed.booking&&(x.bed.state==='empty'||x.bed.shortStay));
  const visibleUnassigned=unassigned.filter(x=>shown==='all'||x.property_id===shown);
  const overlap = beds.filter(x => x.bed.future);
  const shortVacancies=beds.filter(x=>x.bed.shortStay&&!x.bed.booking).length;
  counts.book += overlap.length;
  const openRoom = roomId => setPanel({ roomId });
  const dateFor = x => panel?.key === 'book' ? x.bed.booking?.expected_join_date : x.bed.notice;
  const rows = !panel ? [] : panel.roomId
    ? beds.filter(x => x.room.id === panel.roomId)
    : panel.key==='vacancy'?monthlyVacancies.sort((a,b)=>Number(!!a.bed.shortStay)-Number(!!b.bed.shortStay)):
      beds.filter(x => panel.key === 'book' ? x.bed.booking : x.bed.notice)
      .sort((a, b) => (dateFor(a) || '').localeCompare(dateFor(b) || ''));
  const staying = counts.paid + counts.due + counts.late + counts.ok + counts.pending + counts.short;
  const many = model.props.length > 1;
  return (
    <>
      <section className="today-deck rounded-[22px] p-4 sm:p-5"
        aria-label={`${staying} of ${total} beds occupied, ${counts.empty} empty, ${counts.book} booked`}>
        <p className="font-display text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink">
          {staying}<span className="ml-2 font-sans text-[17px] font-medium tracking-normal text-slate2">staying tonight</span>
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-sm text-slate2"><span>
          <b className="font-semibold text-ink">{counts.empty} vacant</b> of {total} beds</span>
        <button type="button" onClick={()=>setPanel({key:'vacancy'})} className="inline-flex min-h-11 items-center gap-1 text-tint font-semibold">
          {monthlyVacancies.length} available for monthly <ChevronRight size={14} aria-hidden="true"/>
        </button>
        {shortVacancies>0&&<span className="text-xs">Includes {shortVacancies} short stay{shortVacancies===1?'':'s'}</span>}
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
        {panel && <BedDetails key={panel.roomId || panel.key} rows={rows} roomScoped={Boolean(panel.roomId)} noticeScoped={!panel.roomId&&panel.key==='notice'}
          title={panel.roomId ? 'Room ' + (rows[0]?.room.number ?? '') : panel.key === 'book' ? 'Upcoming bookings' : panel.key==='vacancy'?'Available for monthly':'Upcoming departures'}
          onRoom={panel.roomId ? null : openRoom}
          onOpenRoom={panel.roomId && rows[0] && onRooms ? () => onRooms(rows[0].property.id, panel.roomId) : undefined}
          onBooked={onBooked} onBookNew={onBookNew} canManageShort={canManageShort} onShortChanged={onShortChanged} onClose={() => setPanel(null)} />}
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
      {(visibleUnassigned.length>0||unassignedError)&&<section className="rounded-xl border border-border bg-white px-4 py-3">
        <h3 className="text-sm font-semibold text-ink">Unassigned short stays · {visibleUnassigned.length}</h3>
        {unassignedError&&<p role="alert" className="text-xs text-coral">Could not refresh unassigned stays.</p>}
        {visibleUnassigned.map(stay=><div key={stay.id} className="border-t border-border pt-2 mt-2 text-sm">
          <p className="font-semibold">{stay.guest_name}</p>
          <p className="text-xs text-slate2">{model.props.find(p=>p.id===stay.property_id)?.name} · Bed unassigned · Checkout {stay.expected_checkout?.slice(0,10)} {stay.expected_checkout?.slice(11,16)} IST</p>
          {canManageShort&&<ShortStayActions bed={{id:null,shortStay:stay}} onChanged={onShortChanged}/>}
        </div>)}
      </section>}
      {afterGrid}
      {showRent&&(rentStatus === 'ready' ? <RentMeter model={model} month={month} onOpenRent={onOpenRent} /> :
        <section className="rounded-[18px] bg-white p-4 text-sm text-slate2 shadow-card">
          <p role={rentStatus === 'error' ? 'alert' : 'status'}>
            {rentStatus === 'error' ? <>Could not refresh rent totals. <button type="button" onClick={onRentRetry} className="font-semibold text-tint underline">Retry</button></>
              : 'Checking rent totals…'}
          </p>
        </section>)}
    </>
  );
}
