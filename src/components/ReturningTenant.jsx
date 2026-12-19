import { useEffect, useState } from 'react';
import { UserRoundCheck } from 'lucide-react';
import { findStaysByPhone } from '../services/tenantService';
import { fmt, isValidPhone, normalizePhone } from './ui';

export function useStayLookup(propertyId, rawPhone) {
  const phone = propertyId && isValidPhone(rawPhone) ? normalizePhone(rawPhone) : '';
  const key = phone && propertyId + ':' + phone;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setResult(null);
    if (!key) return;
    let current = true;
    const timer = setTimeout(() => {
      findStaysByPhone(propertyId, phone).then(rows => {
        if (current) setResult({key, rows});
      }).catch(() => { if (current) setResult({key, error: true}); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [key, phone, propertyId, attempt]);
  const data = result?.key === key ? result : null;
  return { loading: Boolean(key && !data), rows: data?.rows ?? [], error: data?.error,
    retry: () => setAttempt(n => n + 1) };
}

export function ReturningTenant({ lookup, selected, onSelect, bookingMode }) {
  const {loading, rows, error, retry} = lookup;
  if (loading) return <p role="status" className="text-sm text-slate2">Checking past stays…</p>;
  if (error) return <p role="alert" className="text-sm text-due-ink">Couldn’t check past stays. <button type="button" className="min-h-11 font-semibold underline" onClick={retry}>Retry</button></p>;
  if (!rows.length) return null;
  const active = rows.find(row => row.current_stay);
  const match = rows.find(row => row.stay_id === selected);
  const visible = active ? [active] : match ? [match] : rows;
  return (
    <div aria-live="polite" className={`mt-3 rounded-2xl border p-3 text-sm ${active ? 'border-due/30 bg-due/10' : 'border-tint/20 bg-tint/5'}`}>
      <p className="flex items-center gap-2 font-semibold text-ink">
        <UserRoundCheck size={17} aria-hidden="true" />
        {active ? 'Already staying here' : match ? 'Returning tenant selected' : 'Past stay found'}
      </p>
      {visible.map(row => (
        <div key={row.stay_id} className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 break-words">
            <p className="font-semibold">{row.resident_name}</p>
            <p className="text-slate2">{row.property_name} · Room {row.room_number} · Bed {row.bed_number}</p>
            {row.left_on && <p className="text-slate2">Left {new Date(row.left_on+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}</p>}
            {!active && Number(row.held_deposit)>0 && <p className="text-due-ink">{fmt(row.held_deposit)} deposit held from this stay</p>}
          </div>
          {!active && <button type="button" className="min-h-11 rounded-xl bg-white px-4 font-semibold text-tint shadow-card"
            onClick={() => onSelect(match ? null : row)}>{match ? 'Undo' : bookingMode ? 'Use name' : 'Re-admit'}</button>}
        </div>
      ))}
      <p className="mt-2 text-xs text-slate2">{active ? 'Check the phone number or use Move in Rooms for a transfer.'
        : bookingMode ? 'Confirm readmission at check-in.'
        : match ? 'Choose the new bed and terms below. Previous payments and deposits stay separate.'
        : 'Choose Re-admit for the same person. For a different person, continue with Add tenant.'}</p>
    </div>
  );
}
