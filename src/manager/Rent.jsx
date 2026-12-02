import { useState } from 'react';
import { Btn, Card, WhatsAppLink } from '../components/ui';
import { ActionSheet, AmountField, Field, ManagerStatus, Notice, PageTitle, ReceiptFields, inputClass } from './ui';
import { daysBetween, displayDay, money, paise, rentState } from './datesMoney';
import { previewManagerAnchor } from './service';

const GROUPS = ['Overdue', 'Due today', 'Due soon', 'Upcoming', 'Paid'];

export function RentScreen({ bills, today, upiId, occupancyId, clearResident, showAction }) {
  const [query, setQuery] = useState('');
  const [paid, setPaid] = useState(false);
  const selected = bills.find(bill => bill.occupancy_id === occupancyId);
  const search = query.trim().toLowerCase();
  const matching = bills.filter(bill => (!occupancyId || bill.occupancy_id === occupancyId)
    && `${bill.name} ${bill.room_number} ${bill.phone ?? ''}`.toLowerCase().includes(search)
    && (Number(bill.outstanding_paise) === 0) === paid);

  return (
    <div className="space-y-3">
      <PageTitle title="Rent" />
      {occupancyId && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-mist p-2 pl-3 text-sm">
          <span>{selected?.name ?? 'Selected stay'}</span>
          <Btn size="sm" onClick={clearResident}>All residents</Btn>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <div className="flex gap-1">
          <Btn variant={!paid ? 'secondary' : 'ghost'} aria-pressed={!paid} className="min-h-11" onClick={() => setPaid(false)}>Unpaid</Btn>
          <Btn variant={paid ? 'secondary' : 'ghost'} aria-pressed={paid} className="min-h-11" onClick={() => setPaid(true)}>Paid</Btn>
        </div>
        <input type="search" aria-label="Search rent" placeholder="Name, room or phone" value={query} onChange={event => setQuery(event.target.value)}
          className={`${inputClass} flex-1 basis-36`} />
      </div>
      {matching.length === 0 && <Notice>{paid ? 'No paid bills match.' : 'No unpaid bills match.'}</Notice>}
      {GROUPS.map(label => {
        const group = matching.filter(bill => rentState(bill, today) === label);
        if (!group.length) return null;
        return (
          <section key={label} className="space-y-1.5" aria-label={label}>
            <h2 className="px-1 text-sm font-semibold text-slate2">{label}</h2>
            <Card className="divide-y divide-border">
              {group.map(bill => (
                <div key={bill.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="break-words font-semibold">{bill.name} <span className="text-xs font-normal text-slate2">· Room {bill.room_number}</span></p>
                    <p className="break-words text-sm text-slate2">
                      {money(paid ? bill.charge_paise : bill.outstanding_paise)} · {displayDay(bill.due_on)}
                      {bill.kind === 'bridge' ? ' · Bridge' : bill.kind === 'opening' ? ' · Opening arrears' : ''}
                      {label === 'Overdue' ? ` · ${daysBetween(bill.due_on,today)}d overdue` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!paid && bill.phone && (
                      <WhatsAppLink name={bill.name} phone={bill.phone} roomNumber={bill.room_number} bedNumber={bill.bed_number}
                        rent={Number(bill.outstanding_paise) / 100} billMonth={displayDay(bill.due_on)}
                        label="WhatsApp" upiId={upiId} className="min-h-11" />
                    )}
                    {!paid && <Btn variant="primary" className="min-h-11" onClick={() => showAction('collect', bill)}>Record payment</Btn>}
                    {bill.history?.length > 0 && <Btn className="min-h-11" onClick={() => showAction('bill_history',bill)}>Bill history</Btn>}
                  </div>
                </div>
              ))}
            </Card>
          </section>
        );
      })}
    </div>
  );
}

export function RentAction({ kind, item, today, propertyName, organizationId, save, onClose, showAction }) {
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [bridge, setBridge] = useState({
    bridge_start: item.billing?.next_start ?? today, new_due_on: '', anchor_day: item.billing?.anchor_day ?? 1,
  });

  function updateBridge(event) {
    setBridge(state => ({ ...state, [event.target.name]: event.target.value }));
    setPreview(null);
    setPreviewError('');
  }

  async function previewChange() {
    setPreviewing(true);
    setPreviewError('');
    try {
      setPreview(await previewManagerAnchor(organizationId, item.id, bridge.bridge_start, bridge.new_due_on, bridge.anchor_day));
    } catch (error) { setPreviewError(error.message); }
    finally { setPreviewing(false); }
  }

  if (kind === 'bill_history') {
    const labels = { rent_receipt:'Verified payment', rent_adjustment:'Approved deduction', advance_applied:'Advance applied', correction:'Correction', rent_refund:'Approved rent refund' };
    return (
      <ActionSheet title="Bill history" subtitle={`${item.name} · Due ${displayDay(item.due_on)}`} onClose={onClose}>
        <ul className="divide-y divide-border">
          {item.history.map(entry => <li key={entry.id} className="py-2 text-sm">
            <p className="font-semibold">{labels[entry.kind] ?? entry.kind} · {money(entry.applied_paise || entry.adjustment_paise || entry.cash_paise)}</p>
            <p className="break-words text-slate2">{[displayDay(entry.date),entry.method?.toUpperCase(),entry.reference].filter(Boolean).join(' · ')}</p>
            {entry.note && <p className="break-words text-slate2">{entry.note}</p>}
          </li>)}
        </ul>
        {item.correctable && <Btn variant="secondary" className="mt-2 min-h-11 w-full" onClick={() => showAction('correct',item)}>Correct payment</Btn>}
        {Number(item.refundable_paise) > 0 && <Btn className="mt-2 min-h-11 w-full" onClick={() => showAction('rent_refund',item)}>Record approved refund</Btn>}
      </ActionSheet>
    );
  }

  if (kind === 'rent_refund') {
    return (
      <ActionSheet title="Record approved rent refund" subtitle={item.name} onClose={onClose} submitLabel="Confirm refund"
        onSave={form => save('rent_refund', { ...form,bill_id:item.id,amount_paise:paise(form.amount) })}>
        <Notice>Enter the amount already refunded for this bill under an approved exception.</Notice>
        <AmountField max={Number(item.refundable_paise) / 100} />
        <ReceiptFields today={today} dateName="refund_on" label="Actual refund date" referenceLabel="Refund reference" />
        <Field label="Reason and approval" name="reason" type="textarea" />
      </ActionSheet>
    );
  }

  if (kind === 'anchor') {
    return (
      <ActionSheet title="Change billing day" subtitle={item.name} onClose={onClose} submitLabel="Confirm billing change"
        onSave={async form => {
          if (!preview) throw new Error('Review the bridge first.');
          await save('change_anchor', { ...bridge, reason: form.reason, occupancy_id: item.id, preview });
        }}>
        <Field label="Bridge starts on old cycle date" name="bridge_start" type="date" defaultValue={bridge.bridge_start} onChange={updateBridge} />
        <Field label="First regular due date" name="new_due_on" type="date" onChange={updateBridge} />
        <Field label="New monthly billing day" name="anchor_day" type="number" min="1" max="31" defaultValue={bridge.anchor_day} onChange={updateBridge} />
        <Btn variant="secondary" disabled={previewing || !bridge.new_due_on} className="min-h-11" onClick={previewChange}>Preview bridge</Btn>
        {previewError && <Notice error>{previewError}</Notice>}
        {preview && <Notice>{money(preview.bridge_paise)} for {preview.days} days from {displayDay(preview.bridge_start)}. The next full bill is {money(preview.regular_paise)} on {displayDay(preview.new_due_on)}.</Notice>}
        <Field label="Reason or agreement reference" name="reason" />
      </ActionSheet>
    );
  }
  if (kind === 'correct') {
    return (
      <ActionSheet title="Correct rent payment" subtitle={`${item.name} · ${displayDay(item.due_on)}`} onClose={onClose}
        submitLabel="Record correction" onSave={form => save('correct_rent', { ...form, bill_id: item.id })}>
        <Notice>This creates a dated reversal and reopens the amount due.</Notice>
        <Field label="Correction date" name="corrected_on" type="date" defaultValue={today} max={today} />
        <Field label="Correction reason" name="reason" type="textarea" />
      </ActionSheet>
    );
  }
  return (
    <ActionSheet title="Record verified rent" subtitle={`${item.name} · ${propertyName} · Due ${displayDay(item.due_on)}`}
      submitLabel="Confirm payment" onClose={onClose} onSave={form => {
        const deduction = adjust ? paise(form.deduction) : 0;
        return save('collect_rent', { ...form, bill_id: item.id, amount_paise: paise(form.amount), deduction_paise: deduction });
      }}>
      <div className="flex items-center justify-between"><span className="font-semibold">{money(item.outstanding_paise)} due</span><ManagerStatus label={rentState(item, today)} /></div>
      <Notice>Use the actual bank credit or a verified cash receipt.</Notice>
      <AmountField label="Verified amount (₹)" defaultValue={Number(item.outstanding_paise) / 100} />
      <ReceiptFields today={today} />
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" checked={adjust} onChange={event => setAdjust(event.target.checked)} />
        Approved deduction
      </label>
      {adjust && <>
        <AmountField name="deduction" label="Approved deduction (₹)" />
        <Field label="Deduction reason and approval" name="deduction_reason" type="textarea" />
      </>}
    </ActionSheet>
  );
}
