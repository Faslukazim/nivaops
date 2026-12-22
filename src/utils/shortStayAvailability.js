// Monthly bookings record a joining day, not an arrival time.
// Protect that entire date; a gap stay must leave before it begins.
export function shortStayBedEligibility(bed, checkout) {
  if (!bed || bed.tenant || bed.occupancy || bed.shortStay) return null
  if (bed.status === 'available' && !bed.booking) return { eligible: true, bookedFrom: null }
  if (bed.status !== 'reserved' || !bed.booking) return null
  const bookedFrom = bed.booking.expected_join_date
  const validDate = typeof bookedFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bookedFrom)
  const eligible = validDate && typeof checkout === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(checkout) && checkout.slice(0,10) < bookedFrom
  return { eligible, bookedFrom:validDate?bookedFrom:null }
}
