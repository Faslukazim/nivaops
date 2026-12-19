import { useState } from 'react';
import { CalendarDays, DoorOpen } from 'lucide-react';
import { dateInIndia } from '../utils/receiptDate';

const dateLabel = value => new Date(value + 'T00:00:00Z').toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

export default function HomeMoveOuts({ tenants, properties, bookings, onEditNotice, onBooked }) {
  const [expanded, setExpanded] = useState(false);
  const today = dateInIndia();
  const notices = tenants.filter(t => t.noticeEndDate).sort((a, b) => a.noticeEndDate.localeCompare(b.noticeEndDate));
  const byBed = new Map(bookings.filter(b => b.bed_id && b.status === 'pending').map(b => [b.bed_id, b]));
  return (
    <section className="min-w-0 rounded-[18px] bg-white px-4 pb-2 pt-4 shadow-card">
      <h2 className="flex items-center gap-2 font-display text-[17px] font-semibold text-departure">
        <DoorOpen size={18} aria-hidden="true" /> Move-outs
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-sm font-bold tabular-nums">{notices.length}</span>
      </h2>
      {!notices.length && <p className="py-4 text-sm text-slate2">No scheduled move-outs.</p>}
      <ul className="mt-1 divide-y divide-border">
        {(expanded ? notices : notices.slice(0, 5)).map(t => {
          const booking = byBed.get(t.bedId);
          return (
            <li key={t.id} className="py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-[15px] font-semibold text-ink">{t.name}</p>
                  <p className="text-[13px] text-slate2">{properties.find(p => p.id === t.propertyId)?.name ?? t.propertyName} · Room {t.roomNumber} · Bed {t.bedNumber}</p>
                </div>
                <button type="button" className="min-h-11 shrink-0 text-[13px] font-semibold text-tint" onClick={() => onEditNotice(t)}>Edit notice</button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1.5 text-departure">
                  <DoorOpen size={14} aria-hidden="true" />Vacating {dateLabel(t.noticeEndDate)}
                </span>
                {t.noticeEndDate <= today && <span className="rounded-full bg-due/15 px-2.5 py-1.5 text-due-ink">Checkout pending</span>}
                {booking && <button type="button" onClick={() => onBooked(booking)}
                  className="flex min-h-11 items-center text-reservation">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-reservation/10 px-2.5 py-1.5">
                    <CalendarDays size={14} aria-hidden="true" />Already booked{booking.expected_join_date && ' · ' + dateLabel(booking.expected_join_date)}
                  </span>
                </button>}
              </div>
            </li>
          );
        })}
      </ul>
      {notices.length > 5 && <button type="button" className="min-h-11 w-full border-t border-border text-sm font-semibold text-tint" onClick={() => setExpanded(v => !v)}>{expanded ? 'Show less' : `Show all ${notices.length}`}</button>}
    </section>
  );
}
