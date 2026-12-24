import { useState } from 'react';
import { previewTemporaryPlacement, canReviewTemporaryPlacement } from '../utils/temporaryPlacementPreview';

export default function TemporaryPlacementPreview({ bed, room, rooms, today }) {
  const [transferDay, setTransferDay] = useState('');
  if (!canReviewTemporaryPlacement(bed, today)) return null;
  const { reason, candidates } = previewTemporaryPlacement({ originalBed: bed, originalRoom: room, rooms, transferDay, today });
  return <details className="mt-2 rounded-xl border border-border bg-white px-3 py-2">
    <summary className="cursor-pointer text-sm font-semibold text-tint">Review temporary bed options</summary>
    <div className="mt-2 space-y-2 text-xs text-slate2">
      <p>Planning only. This does not reserve a temporary bed or change the original paid booking. A linked check-in and transfer are not yet supported.</p>
      <label className="block font-semibold text-ink">
        Expected transfer day
        <input type="date" className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-ink"
          value={transferDay} min={bed.booking.expected_join_date} onChange={event => setTransferDay(event.target.value)} />
      </label>
      {transferDay ? reason ? <p role="status">{reason}</p> : candidates.length ? <ul className="divide-y divide-border">
        {candidates.map(candidate => <li key={candidate.bedId} className="py-2">
          <p className="font-semibold text-ink">Room {candidate.roomNumber} · Bed {candidate.bedNumber}</p>
          <p>{candidate.status === 'checkout_required' ? 'Actual checkout must be confirmed (notice ' + candidate.recordedDeparture + ')' : 'Currently empty; recheck before arrival'}</p>
          {candidate.nextArrival && <p>Next confirmed arrival {candidate.nextArrival}; keep that booking protected.</p>}
        </li>)}
      </ul> : <p role="status">No suitable candidate in the current room snapshot.</p> : <p>Choose a proposed transfer date. Review with the guest and confirm actual checkout before any action.</p>}
    </div>
  </details>;
}
