import {ExtensionReviewCard} from './components/ExtensionReviewCard';
import {collectionDisposition} from './utils/extensionProjection.mjs';
import ActionSheet from './components/ActionSheet';
import TenantAdmissionDetails from './components/TenantAdmissionDetails';
import { paymentDraft, tenantPaymentOptions } from './utils/paymentMessage';
import { whatsapp } from './utils/staybMessage';
import MenuAction from './components/MenuAction';
import { nextRenewal, received } from './utils/stayReview';
import { earlierStay, mealPlan } from './services/tenantService';
import { fetchRoomsWithOccupants } from './services/propertyService';
import { MoveBedForm } from './RoomsPage';
import { dateInIndia } from './utils/receiptDate';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, ReceiptText, UserRound, Loader2, MessageCircle, Phone, X, Settings2, Pencil, DoorOpen, CalendarDays, ArrowLeftRight } from 'lucide-react';
import { Btn, IconBtn, StatusBadge, fmt, normalizePhone, isValidPhone } from './components/ui';
import { fetchTenantPaymentHistory } from './services/paymentService';
import { getIdPhotoUrl, fetchTenantRentAdjustments } from './services/incomeService';
import { staffDriveId } from './lib/staybDriveId';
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

function PreviousVisit({id,seen}) {
  const [stay,setStay]=useState(null);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  if (seen.includes(id)) return null;
  if (!stay) return <button type="button" className="min-h-11 text-sm font-semibold text-tint" disabled={busy}
    onClick={async()=>{setBusy(true);try{setStay(await earlierStay(id));}catch{setError(true);}finally{setBusy(false);}}}>
    {error?'Couldn’t load previous stay · Retry':busy?'Loading…':'View previous stay'}</button>;
  return <section className="space-y-2 border-t border-border py-2 text-sm">
    <p>Previous stay · Room {stay.roomNumber} · Bed {stay.bedNumber}</p>
    <p>{stay.joinDate} – {stay.endDate} · Deposit {fmt(stay.depositAmount)} ({stay.depositStatus})</p>
    <StayHistory tenant={stay} seen={seen}/>
  </section>;
}

export function StayHistory({tenant,seen=[]}) {
  const [open,setOpen]=useState(false);
  return <>
    {open ? <Payments tenant={tenant}/> : <button className="min-h-11 text-sm font-semibold text-tint" onClick={()=>setOpen(true)}>Load payment history</button>}
    {tenant.previousStayId && <PreviousVisit key={'previous-stay:'+tenant.previousStayId} id={tenant.previousStayId} seen={[...seen,tenant.occupancyId]}/>}
  </>;
}

function Payments({tenant,active=false}) {
  const [open,setOpen]=useState(!active);
  const panelId=useId();
  const [history,setHistory]=useState(null);
  const [attempt,retry]=useState(0);
  const [failed,setFailed]=useState(false);
  const [adjustments,setAdjustments]=useState(null),[adjustmentFailed,setAdjustmentFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    setFailed(false);
    setHistory(null);
    setAdjustments(null);setAdjustmentFailed(false);
    fetchTenantRentAdjustments(tenant.id).then(data=>{if(current)setAdjustments(data);}).catch(()=>{if(current)setAdjustmentFailed(true);});
    fetchTenantPaymentHistory(tenant.id).then(data=>{if(current)setHistory(data);})
      .catch(()=>{if(current)setFailed(true);});
    return ()=>{current=false;};
  },[tenant.id,attempt]);
  const outstanding=(history??[]).filter(p=>p.month<=dateInIndia().slice(0,7)).reduce((sum,p)=>sum+collectionDisposition(p).due/100,0);
  return <>
    {active && outstanding>0 && <p className="text-sm font-semibold">Outstanding through this month · {fmt(outstanding,2)}</p>}
          <section className="overflow-hidden rounded-[18px] border border-border">
            <button type="button" aria-expanded={open} aria-controls={panelId}
              className={`flex min-h-12 w-full items-center gap-3 p-3 text-left text-sm font-semibold text-ink hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-tint ${open ? 'bg-mist' : 'bg-white'}`}
              onClick={()=>setOpen(value=>!value)}>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-tint/10 text-tint"><ReceiptText size={17} aria-hidden="true" /></span>
              Payment history
              <ChevronRight size={16} aria-hidden="true" className={`ml-auto shrink-0 text-slate2 transition-transform ${open ? 'rotate-90' : ''}`} />
            </button>
            <div id={panelId} hidden={!open}>
            {open && (
            failed ? <button type="button" className="min-h-11 px-3 text-coral" onClick={()=>retry(n=>n+1)}>Couldn’t load payments · Retry</button> : history === null ? (
              <div role="status" aria-label="Loading payment history" className="flex justify-center p-3">
                <Loader2 className="h-4 w-4 animate-spin text-slate2" aria-hidden="true" />
              </div>
            ) : history.length === 0 ? (
              <p className="border-t border-border p-3 text-sm text-slate2">No payment records</p>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {history.map((payment, index) => payment.extensionProjection?(
                  <li key={payment.id??index} className="p-3"><ExtensionReviewCard record={{...payment,billMonth:payment.month}}/></li>
                ):(
                  <li key={`${payment.month}-${index}`} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <span>
                      {formatMonth(payment.month)}{payment.extensionProjection?' · Original bill':''}
                      {payment.status === 'paid' && payment.paid_at && (
                        <span className="block text-xs text-slate2">Paid {dateInIndia(new Date(payment.paid_at))}</span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
                      {fmt(payment.status==='paid' ? received(payment) : payment.amount, 2)}
                      <StatusBadge label={payment.status==='unpaid' && Number(payment.partial_total)>0 ? 'Partial' : undefined} status={payment.status === 'paid' ? 'paid' : Number(payment.partial_total)>0 ? 'partial' : 'unpaid'} />
                    </span>
                    {payment.status==='unpaid' && <p className="w-full text-xs">Received {fmt(received(payment),2)} · Due {fmt(payment.amount,2)}</p>}
                    {payment.deduction_reason && <p className="w-full break-words text-xs">Deduction · {payment.deduction_reason}</p>}
                    {payment.installments?.map(entry => <span key={entry.id} className="w-full break-words text-xs text-slate2">
                      {dateInIndia(new Date(entry.at))} · {fmt(entry.amount,2)} received · {entry.method} {entry.reference}
                    </span>)}
                    {payment.status === 'paid' && payment.receipt_method && <span className="w-full break-words text-xs text-slate2">
                      Final receipt · {fmt(payment.amount_collected,2)} · {payment.receipt_method} {payment.receipt_reference}
                    </span>}
                  </li>
                ))}
              </ul>
            ))}
            {open&&adjustmentFailed&&<button type="button" className="min-h-11 px-3 text-coral" onClick={()=>retry(n=>n+1)}>Couldn’t load rent adjustments · Retry</button>}
            {open&&adjustments?.length>0&&<div className="border-t border-border">
              <p className="px-3 pt-3 text-xs font-semibold text-slate2">Rent cycle adjustments</p>
              <ul className="divide-y divide-border">{adjustments.map(entry=><li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                <span>Rent cycle adjustment <span className="block text-xs text-slate2">Paid {entry.date} · {entry.short_stay_receipt_method||'Recorded'}</span></span>
                <span className="flex items-center gap-2 font-medium tabular-nums">{fmt(entry.amount,2)} <StatusBadge status="paid"/></span>
                {entry.note&&<p className="w-full break-words text-xs text-slate2">{entry.note}</p>}
              </li>)}</ul>
            </div>}
            </div>
          </section>
  </>;
}

function Transfer({tenant,properties,onMove}) {
  const [rooms,setRooms]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function run(action){
    setBusy(true);setError('');
    try {await action();} catch(e){setError(e.message);} finally{setBusy(false);}
  }
  return <>
    {error && <p role="alert" className="text-sm text-coral">{error}</p>}
    {rooms ? <MoveBedForm tenant={tenant} rooms={rooms} fromRoomId={tenant.roomId} saving={busy}
      onCancel={()=>{setRooms(null);setError('');}} onConfirm={(r,b)=>run(()=>onMove(tenant,r,b))}/> :
      <MenuAction icon={ArrowLeftRight} disabled={busy} onClick={()=>run(async()=>{
        const rows=(await Promise.all(properties.map(async property=>
          (await fetchRoomsWithOccupants(property.id)).map(r=>({...r,property}))))).flat();
        if (!rows.some(r=>r.id===tenant.roomId)) throw Error('Refresh to check the current room.');
        setRooms(rows);
      })}>{busy?"Loading beds…":"Move bed"}</MenuAction>}
  </>;
}

function TenantWhatsApp({tenant,property,phone}) {
  const [open,setOpen]=useState(false);
  const [history,setHistory]=useState(null);
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const trigger=useRef(null);
  useEffect(()=>{
    if(!open)return;
    let current=true;
    setHistory(null);setFailed(false);
    fetchTenantPaymentHistory(tenant.id).then(rows=>{if(current)setHistory(rows);})
      .catch(()=>{if(current)setFailed(true);});
    return ()=>{current=false;};
  },[open,tenant.id,retry]);
  const options=tenantPaymentOptions(history,tenant,dateInIndia());
  const close=()=>{setOpen(false);requestAnimationFrame(()=>trigger.current?.focus());};
  const linkClass="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-mist";
  return <>
    <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}
      className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-leaf/20 bg-leaf/5 text-sm font-semibold text-green-hover hover:bg-leaf/10">
      <MessageCircle className="h-4 w-4" aria-hidden="true"/> WhatsApp
    </button>
    <ActionSheet title="WhatsApp" subtitle={tenant.name} open={open} onClose={close}>
      {failed ? <button className={linkClass} onClick={()=>setRetry(n=>n+1)}>Couldn’t load payments · Retry</button> : history===null ?
        <p role="status" className="px-3 py-2 text-sm text-slate2">Checking saved payments…</p> : options.map(option=>{
        const message=paymentDraft({name:tenant.name,roomNumber:tenant.roomNumber,bedNumber:tenant.bedNumber,organizationId:property?.organization_id,upiId:property?.upi_id,...option});
        return message&&<a key={option.month} target="_blank" rel="noreferrer" href={whatsapp(phone,message)} className={linkClass}>
          <MessageCircle size={17} className="shrink-0 text-green-hover" aria-hidden="true"/>
          <span className="min-w-0 flex-1">{option.extension?'Additional stay charge':option.partialTotal>0?'Rent balance':'Rent reminder'}<span className="block text-xs font-normal text-slate2">{option.extension?`${option.extension.days} nights · Checkout ${option.extension.end}`:formatMonth(option.month)}</span></span>
          <span className="shrink-0 tabular-nums">{fmt(option.rent,2)}</span>
        </a>;
      })}
      <a className={linkClass} target="_blank" rel="noreferrer" href={`https://wa.me/${phone}`}><MessageCircle size={17} className="text-slate2" aria-hidden="true"/>Open chat</a>
      {!tenant.noticeEndDate && <a className={linkClass} target="_blank" rel="noreferrer" href={whatsapp(phone,`Hi ${tenant.name}, welcome to ${property?.name || 'your new home'}! You’re checked in to Room ${tenant.roomNumber}, Bed ${tenant.bedNumber}. If meals are included, we’ll share your private meal link separately. For help with your stay or rent, reply here.`)}> <MessageCircle size={17} className="text-slate2" aria-hidden="true"/>Welcome message</a>}
    </ActionSheet>
  </>;
}

export default function TenantProfile({ tenant, booking, onMove, properties, onClose, onOpenRent, onEdit, onVacate, onCancelNotice, onScheduleVacate, canViewAdmission = false }) {
  const dialog = useRef(null);
  const titleId = useId();
  const [food,setFood]=useState('Checking meals…');
  const [idPhotoUrl, setIdPhotoUrl] = useState(null);
  const [detailsOpen,setDetailsOpen]=useState(false);
  const [idError,setIdError]=useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(()=>{
    let current=true;
    mealPlan(tenant.occupancyId).then(included=>{
      if(current)setFood(included==null?'Meal plan unassigned':included?'Meals included':'Without meals');
    }).catch(()=>{if(current)setFood('Meal plan unavailable');});
    return ()=>{current=false;};
  },[tenant.occupancyId]);

  useEffect(() => {
    setIdPhotoUrl(null);
    setIdError(false);
    if (!detailsOpen || !tenant.id_photo_url) return;
    if (staffDriveId(tenant.id_photo_url)) {
      setIdPhotoUrl('/?tenant-id=' + encodeURIComponent(tenant.id));
      return;
    }
    let current = true;
    getIdPhotoUrl(tenant.id_photo_url).then(url => { if (current) {setIdPhotoUrl(url);setIdError(!url);} }).catch(() => {if(current)setIdError(true);});
    return () => { current = false; };
  }, [detailsOpen, tenant.id, tenant.id_photo_url]);

  const status = computeTenantStatus(tenant);
  const property = properties.find(item => item.id === tenant.propertyId);
  const phone = isValidPhone(tenant.phone)?normalizePhone(tenant.phone).slice(1):'';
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
          <section className="rounded-xl border border-border p-3" aria-label="Tenant overview">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold tabular-nums">{fmt(tenant.monthlyRent, 2)} <span className="text-sm font-normal text-slate2">/ month</span></p>
              <TenantRentStatus status={status} />
            </div>
            <p className="mt-1 text-sm text-slate2">{tenant.rentDueDay && <>Next renewal {nextRenewal(tenant,dateInIndia())} · </>}{food}</p>
            {tenant.noticeEndDate && <p className="mt-1 text-sm font-medium text-amber-800">On notice · checkout {new Date(tenant.noticeEndDate + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</p>}
            <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
              {onOpenRent&&<Btn variant="primary" className="min-h-11 min-w-0" onClick={() => onOpenRent(tenant)}>
                View rent
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Btn>}
              {onEdit&&<Btn variant="secondary" className="min-h-11 min-w-0" onClick={() => onEdit(tenant)}>
                <Pencil className="h-4 w-4 shrink-0" aria-hidden="true" />
                Edit tenant
              </Btn>}
            </div>
          </section>

          {phone && (
            <div className="flex items-center gap-2">
              <a href={`tel:+${phone}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-white text-sm font-semibold hover:bg-mist">
                <Phone className="h-4 w-4" aria-hidden="true" /> Call
              </a>
              <TenantWhatsApp tenant={tenant} phone={phone} property={property}/>
            </div>
          )}

          {onOpenRent&&<Payments key={'payments:'+tenant.id} tenant={tenant} active/>}

          {(onMove||onVacate||onScheduleVacate)&&<section className="overflow-hidden rounded-[18px] border border-border" aria-label="Stay management">
            <h3 className="flex min-h-12 items-center gap-3 p-3 text-sm font-semibold text-ink">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-tint/10 text-tint"><Settings2 size={17} aria-hidden="true"/></span>
              Stay management
            </h3>
            {tenant.noticeEndDate && (
              <div className="space-y-2 border-t border-border bg-amber/10 p-3">
                <p className="text-sm font-medium">Moving out on {new Date(tenant.noticeEndDate + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</p>
                {booking && <p className="text-sm">Next booking · {booking.expected_join_date}. Move or cancel that booking before withdrawing notice.</p>}
                {onVacate&&<Btn variant="secondary" className="min-h-11 w-full" onClick={() => onVacate(tenant)}>Confirm checkout</Btn>}
              </div>
            )}
            <div className="space-y-1 border-t border-border px-3 py-2">
              {onMove && <Transfer key={'transfer:'+(tenant.occupancyId??tenant.id)} tenant={tenant} properties={properties} onMove={onMove}/>}
              {onScheduleVacate&&<MenuAction icon={CalendarDays} onClick={()=>onScheduleVacate(tenant)}>{tenant.noticeEndDate?'Edit vacate notice':'Schedule vacate'}</MenuAction>}
              {onCancelNotice&&tenant.noticeEndDate && !booking && <MenuAction icon={CalendarDays} onClick={()=>onCancelNotice(tenant)}>Withdraw notice</MenuAction>}
              {onVacate&&!tenant.noticeEndDate && <div className="mt-1 border-t border-border pt-1"><MenuAction icon={DoorOpen} danger onClick={()=>onVacate(tenant)}>Vacate tenant</MenuAction></div>}
            </div>
          </section>}

          <details className="group overflow-hidden rounded-[18px] border border-border" onToggle={event=>setDetailsOpen(event.currentTarget.open)}>
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 p-3 text-sm font-semibold text-ink hover:bg-mist group-open:bg-mist [&::-webkit-details-marker]:hidden">
              <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-tint/10 text-tint"><UserRound size={17} aria-hidden="true" /></span>
              Tenant details
              <ChevronRight size={16} aria-hidden="true" className="ml-auto text-slate2 transition-transform group-open:rotate-90" />
            </summary>
            <dl className="space-y-2 border-t border-border p-3 text-sm">
              {tenant.phone && <div className="flex justify-between gap-2"><dt className="text-slate2">Phone</dt><dd>{tenant.phone}</dd></div>}
              {tenant.checkedIn && <p>Checked in {tenant.checkedIn} · {tenant.id_photo_url?'ID attached':'ID pending'}</p>}
              {Object.entries(tenant.admissionDetails||{}).map(([k,v])=><div key={k} className="break-words"><dt className="text-slate2">{k}</dt><dd>{String(v)}</dd></div>)}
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
              {tenant.id_photo_url && !idPhotoUrl && detailsOpen && <p className="text-xs text-slate2">{idError?'ID attached · could not load access. Reopen details to retry.':'ID attached · loading access…'}</p>}
              {idPhotoUrl && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate2">ID photo</dt>
                  <dd><a href={idPhotoUrl} target="_blank" rel="noreferrer" className="font-medium text-green-hover hover:underline">View photo</a></dd>
                </div>
              )}
            </dl>
            {tenant.previousStayId && <section className="border-t border-border px-3"><PreviousVisit key={'previous-stay:'+tenant.previousStayId} id={tenant.previousStayId} seen={[tenant.occupancyId]}/></section>}
          </details>
          {canViewAdmission && <TenantAdmissionDetails key={tenant.id+':'+tenant.occupancyId} tenant={tenant}/>}

        </div>
      </div>
    </dialog>,
    document.body,
  );
}
