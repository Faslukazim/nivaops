export function getAvailability(rooms, today, moveInDate = '') {
  const available = [];
  const expected = [];
  for (const room of rooms) {
    for (const bed of room.beds ?? []) {
      if (bed.booking) continue;
      if (!bed.tenant && bed.status === 'available') {
        available.push({ room, bed });
      } else if (bed.tenant && bed.occupancy?.notice_end_date) {
        const checkout = bed.occupancy.notice_end_date;
        // Allow a full day boundary for checkout and cleaning. Past notices
        // need confirmation, so do not promise a new move-in date for them.
        const d = new Date(checkout + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + 1);
        const expectedFrom = d.toISOString().slice(0, 10);
        const pending = checkout <= today;
        if (!moveInDate || (!pending && expectedFrom <= moveInDate)) {
          expected.push({ room, bed, checkout, expectedFrom, pending });
        }
      }
    }
  }
  expected.sort((a, b) => a.checkout.localeCompare(b.checkout) || String(a.room.room_number).localeCompare(String(b.room.room_number)));
  return { available, expected };
}
