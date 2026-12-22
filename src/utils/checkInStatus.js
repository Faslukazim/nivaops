export function checkInStatus(bed, bookingId, date, today) {
  if (!bed || bed.booking?.id !== bookingId) return 'Verify reservation';
  if (bed.shortStay) return !date||date>today?'Upcoming':'Relocate short stay';
  if (bed.occupancy || bed.tenant || bed.status === 'occupied') return 'Awaiting checkout';
  if (bed.status !== 'reserved') return 'Verify reservation';
  if (!date || date > today) return 'Upcoming';
  return 'Ready to check in';
}
