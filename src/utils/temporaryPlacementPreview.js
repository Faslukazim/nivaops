// Read-only planning aid. No bed is held by this function. It must not be
// used as a booking/allocation predicate or a check-in authorization.
function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function canReviewTemporaryPlacement(originalBed, today) {
  const booking = originalBed?.booking;
  return Boolean(
    originalBed?.id && originalBed.status === 'occupied' && originalBed.tenant &&
    originalBed.occupancy?.status === 'active' &&
    booking && booking.status === 'pending' && Number(booking.advance_amount) > 0 &&
    !booking.hold_until && !booking.payment_submission &&
    validDay(booking.expected_join_date) && validDay(today) && booking.expected_join_date >= today
  );
}

export function previewTemporaryPlacement({ originalBed, originalRoom, rooms, transferDay, today }) {
  if (!canReviewTemporaryPlacement(originalBed, today) || !originalRoom?.property?.id) {
    return { reason: 'Review the current confirmed booking and refresh Rooms.', candidates: [] };
  }
  const arrival = originalBed.booking.expected_join_date;
  if (!validDay(transferDay) || transferDay <= arrival ||
      (validDay(originalBed.occupancy.notice_end_date) && transferDay <= originalBed.occupancy.notice_end_date)) {
    return { reason: 'Choose a transfer day after arrival and the original bed’s recorded departure.', candidates: [] };
  }
  const candidates = [];
  for (const room of rooms ?? []) {
    if (room.property?.id !== originalRoom.property.id || room.status !== 'active' ||
        !Number.isInteger(Number(room.capacity)) || Number(room.capacity) < 1) continue;
    for (const bed of room.beds ?? []) {
      if (bed.id === originalBed.id || !/^\d+$/.test(String(bed.bed_number)) ||
          Number(bed.bed_number) < 1 || Number(bed.bed_number) > Number(room.capacity)) continue;
      // Do not include live short stays, even if a future checkout is noted.
      if (bed.shortStay) continue;
      // Any hold awaiting proof is uncertain regardless of its proposed date.
      const future = bed.booking;
      if (future && (future.status !== 'pending' || future.hold_until || future.payment_submission ||
          !(Number(future.advance_amount) > 0) || !validDay(future.expected_join_date) ||
          future.expected_join_date <= transferDay)) continue;
      const occ = bed.occupancy;
      const active = Boolean(occ?.status === 'active' && bed.tenant);
      let status;
      if (bed.status === 'occupied' && active && validDay(occ.notice_end_date) && occ.notice_end_date < arrival) {
        status = 'checkout_required';
      } else if (!bed.tenant && !occ && (
        (bed.status === 'available' && !future) || (bed.status === 'reserved' && future))) {
        status = 'currently_empty';
      } else continue;
      candidates.push({ bedId: bed.id, roomId: room.id, roomNumber: room.room_number,
        bedNumber: bed.bed_number, status, recordedDeparture: active ? occ.notice_end_date : null,
        nextArrival: future?.expected_join_date ?? null });
    }
  }
  // Prefer free beds without another booking, but never claim either interval.
  const score = item => (item.status === 'checkout_required' ? 2 : 0) + (item.nextArrival ? 1 : 0);
  candidates.sort((a, b) => score(a) - score(b) || String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true }) || Number(a.bedNumber) - Number(b.bedNumber));
  return { reason: null, candidates };
}
