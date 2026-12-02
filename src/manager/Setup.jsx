import { useEffect, useState } from 'react';
import { Btn, Card } from '../components/ui';
import { AmountField, Field, Notice, PageTitle } from './ui';
import { money, paise } from './datesMoney';
import { getManagerRoster, managerCommand } from './service';
import { OPENING_HEADERS, openingRequestId, parseOpeningCsv } from './opening';

const ROOM_TYPES = [['4-sharing','Four-sharing'],['3-sharing','Three-sharing'],['4-sharing AC','AC four-sharing']];

export default function ManagerSetup({ organizationId, property, settings, refreshSettings, canConfigure }) {
  const [rows, setRows] = useState([]);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [inventory, setInventory] = useState(null);
  const [inventoryError, setInventoryError] = useState('');
  useEffect(() => {
    if (!settings.available || !canConfigure) return;
    let current = true;
    setInventory(null);
    setInventoryError('');
    getManagerRoster(organizationId,property.id).then(data => {
      if (!Array.isArray(data?.rooms) || !Array.isArray(data?.stays) || !Array.isArray(data?.bookings)) {
        throw new Error('Inventory is unavailable. Check the workspace migration before importing.');
      }
      if (current) setInventory(data);
    }).catch(err => { if (current) setInventoryError(err.message || 'Could not load workspace inventory.'); });
    return () => { current = false; };
  }, [organizationId,property.id,settings.available,canConfigure,status]);

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([OPENING_HEADERS.join(',')+'\n'],{ type:'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'nivaops-opening-template.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url),0);
  }

  async function selectFile(event) {
    setRows([]);
    setReviewed(false);
    setError('');
    try {
      const file = event.target.files?.[0];
      if (file) setRows(parseOpeningCsv(await file.text()));
    } catch (err) { setError(err.message); }
  }

  async function importRows() {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (!reviewed) throw new Error('Confirm the source records first.');
      const ids = await openingRequestId(rows);
      const result = await managerCommand(organizationId,'import_opening',{ rows,reviewed:true },ids);
      setStatus(`${result.rows} opening records imported.`);
      setRows([]);
      setReviewed(false);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function save(event) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const rent_defaults = Object.fromEntries(ROOM_TYPES.flatMap(([code]) => form[code] ? [[code,paise(form[code])]] : []));
      await managerCommand(organizationId,'settings',{
        enabled:settings.enabled || form.enable === 'on',
        reconciled:form.reconciled === 'on',
        admission_paise:paise(form.admission),
        deposit_paise:paise(form.deposit),
        advance_percent:Number(form.advance),
        notice_days:Number(form.notice),
        rent_defaults,
      });
      await refreshSettings();
      setStatus('Manager settings saved.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  if (!settings.available) return <Notice>Manager operations will be available after the staging migrations are installed.</Notice>;
  if (!canConfigure) return null;
  const openLiability = rows.filter(row=>row.kind==='deposit'||row.kind==='advance').reduce((amount,row) => amount + Number(row.amount_paise || 0),0);
  return (
    <div className="space-y-3">
      <PageTitle title="Manager setup" />
      {error && <Notice error>{error}</Notice>}
      {status && <Notice>{status}</Notice>}
      <Card className="p-4">
        <form onSubmit={save} className="grid gap-3">
          <h2 className="text-sm font-semibold">Admission and booking defaults</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <AmountField name="admission" label="Admission fee (₹)" defaultValue={(settings.admission_paise ?? 50000) / 100} />
            <AmountField name="deposit" label="Security deposit (₹)" defaultValue={(settings.deposit_paise ?? 50000) / 100} />
            <Field type="number" name="advance" label="Booking advance (%)" min="0" max="100" step="0.01" defaultValue={settings.advance_percent ?? 50} />
            <Field type="number" name="notice" label="Deposit notice days" min="0" max="365" defaultValue={settings.notice_days ?? 14} />
          </div>
          <details>
            <summary className="cursor-pointer py-2 text-sm">Suggested room rents</summary>
            <div className="grid gap-2 sm:grid-cols-3">
              {ROOM_TYPES.map(([code,label])=><AmountField key={code} name={code} label={label} required={false}
                defaultValue={settings.rent_defaults?.[code] ? settings.rent_defaults[code]/100 : ''} />)}
            </div>
          </details>
          {!settings.enabled && <>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="reconciled" /> I reconciled the verified opening records for both properties.</label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="enable" /> Enable manager operations for this workspace.</label>
          </>}
          <Btn type="submit" variant="primary" className="min-h-11" disabled={busy}>Save settings</Btn>
        </form>
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Opening balances</h2>
        <p className="text-sm text-slate2">Prepare the import from verified records. Opening liabilities and arrears do not create cash receipts.</p>
        {inventoryError && <Notice error>{inventoryError}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Btn variant="secondary" className="min-h-11" onClick={downloadTemplate}>CSV template</Btn>
          <Btn className="min-h-11" onClick={async () => {
            try { await navigator.clipboard.writeText(property.id); setStatus('Property ID copied.'); }
            catch { setError('Could not copy the property ID.'); }
          }}>Copy property ID</Btn>
        </div>
        {inventory && <details className="text-sm">
          <summary className="cursor-pointer">Inventory and record IDs · {inventory.rooms.length} rooms · {inventory.rooms.reduce((count,room)=>count+room.beds.length,0)} beds</summary>
          <ul className="space-y-1 p-2 text-xs text-slate2">
            {inventory.stays.map(stay=><li key={stay.id} className="break-all">{stay.name} · Room {stay.room_number} · {stay.id}</li>)}
            {inventory.bookings.map(booking=><li key={booking.id} className="break-all">Booking · {booking.name} · {booking.id}</li>)}
            {inventory.rooms.flatMap(room=>room.beds.map(bed=><li key={bed.id} className="break-all">Room {room.room_number}, bed {bed.bed_number} · {bed.id}</li>))}
          </ul>
        </details>}
        <Field label="Review opening CSV" name="csv" type="file" accept=".csv,text/csv" onChange={selectFile} />
        {rows.length > 0 && <>
          <Notice>{rows.length} rows · {rows.filter(row=>row.kind==='stay').length} stays · {money(openLiability)} in deposit and advance liabilities</Notice>
          <details className="text-sm">
            <summary className="cursor-pointer">Review source references</summary>
            <ul className="max-h-48 overflow-auto p-2 text-xs">{rows.map((row,index)=><li key={index}>{row.kind} · {row.reference} · {row.as_of}</li>)}</ul>
          </details>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={event=>setReviewed(event.target.checked)} /> I checked these rows against the source records.</label>
          <Btn variant="primary" className="min-h-11 w-full" disabled={!reviewed || busy} onClick={importRows}>Import reviewed records</Btn>
        </>}
      </Card>
    </div>
  );
}
