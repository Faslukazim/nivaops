// The mess is closed from 24 to 27 December 2026. Only new requests whose
// entire date range lies within that closure are restricted; historical prices
// and requests crossing either boundary retain the existing booking policy.
export function isChristmasClosedStay(arrival, checkout) {
  return typeof arrival==='string' && typeof checkout==='string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(arrival) && /^\d{4}-\d{2}-\d{2}$/.test(checkout) &&
    arrival >= '2026-12-24' && checkout <= '2026-12-27' && checkout > arrival
}
export function applyChristmasFoodRestriction(form) {
  return isChristmasClosedStay(form.arrival, form.checkout) && form.food === 'with'
    ? {...form, food:'without'} : form
}
