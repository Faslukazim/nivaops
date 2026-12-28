import React from 'react';
import {collectionDisposition} from '../utils/extensionProjection.mjs';
const money = paise => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(paise/100);
export function ExtensionReviewCard({record,onView,compact=false}) {
  const p=record.extensionProjection;
  if(!p)return null;
  const d=collectionDisposition(record);
  if(d.holdReason==='linked_prior_extension')return <div className="space-y-2 px-4 py-3 text-sm" aria-label="Related extension awaiting review">
    <div className="font-semibold">{record.name??'Renewal'} · {record.billMonth??record.month}</div>
    <p className="text-xs text-slate2">Renewal on hold: resolve the earlier extension before collecting this cycle. No payment or deposit has been duplicated on this bill.</p>
    {onView&&<button type="button" className="min-h-11 rounded-xl border border-border px-3 font-semibold" onClick={onView}>Review stay</button>}
  </div>;
  if(compact&&d.kind==='review'){
    const scenario=(label,value)=><div className="flex flex-wrap justify-between gap-x-3 py-1">
      <dt className="text-slate2">{label}</dt><dd className="font-medium tabular-nums">{money(Math.abs(value))}{value<0?' refund review':''}</dd>
    </div>;
    return <section aria-label="Extension settlement" className="space-y-3 pb-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-auto"><p className="break-words font-semibold">{record.name??'Extension payment'}</p>
        <p className="text-xs text-slate2">{record.roomNumber && 'Room '+record.roomNumber+' · '}{record.billMonth??record.month}</p></div>
        <span className="rounded-full bg-gray-100 px-2 py-1 text-xs text-slate2">Duration pending</span>
      </header>
      <div className="rounded-xl border border-border p-3">
        <p className="text-xs text-slate2">Verified receipts</p>
        <strong className="text-xl tabular-nums">{money(p.grossReceived??p.received)}</strong>
        <dl className="mt-2 text-xs">
          {p.refunded>0&&<>{scenario('Refunded',p.refunded)}{scenario('Net receipts',p.received)}</>}
          {scenario('If extended',p.extensionBalance)}
          {scenario('If renewed',p.renewalBalance)}
          <div className="mt-1 border-t border-border pt-1">{scenario('Deposit held · unapplied',p.depositHeld)}</div>
        </dl>
      </div>
      <p className="text-xs text-slate2">Possible balances only. Confirm the stay duration before collecting.</p>
      {onView&&<button type="button" className="min-h-11 w-full rounded-xl bg-tint px-3 font-semibold text-white" onClick={onView}>Review stay</button>}
    </section>
  }
  return <div className="space-y-2 px-4 py-3 text-sm" aria-label="Extension settlement">
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{record.name??'Extension payment'}</span><span className="text-xs font-semibold text-slate2">{d.kind==='review'?'Duration pending review':d.kind==='refund'?'Refund review':d.kind==='ready_to_finalize'?'Ready to finalize':p.state==='renewal'?'Renewal balance':d.kind==='settled'?'Extension covered':'Extension balance'}</span></div>
    <p className="text-xs text-slate2">{record.roomNumber && `Room ${record.roomNumber} · `}Original bill {record.billMonth??record.month}</p>
    <p>Verified receipts: <strong>{money(p.grossReceived??p.received)}</strong></p>
    {p.refunded>0&&<p>Verified refunds: {money(p.refunded)} · Net receipts: {money(p.received)}</p>}
    {d.kind==='review'?<div className="space-y-1 text-xs"><p>If extension confirmed: {p.extensionBalance<0?`${money(-p.extensionBalance)} refund review`:money(p.extensionBalance)+' remaining'}</p><p>If renewed: {p.renewalBalance<0?`${money(-p.renewalBalance)} refund review`:money(p.renewalBalance)+' remaining'}</p><p>Deposit held: {money(p.depositHeld)}. No deposit adjustment recorded.</p><p>Do not collect a final balance before the stay duration is decided.</p></div>:<><p>Extension gross: {money(p.extensionGross)} · Approved deposit credit: {money(p.approvedCredit)}</p><p>{d.kind==='refund'?`Refund obligation: ${money(d.refund)}`:d.kind==='settled'?'Settlement complete':d.kind==='ready_to_finalize'?'No remaining balance · confirm final checkout or renewal':`Balance: ${money(d.due)}`}</p></>}
    {onView&&<button type="button" className="min-h-11 rounded-xl border border-border px-3 font-semibold" onClick={onView}>Review stay</button>}
  </div>;
}
