// StayB Elite standard AC tariffs, keyed by stable room IDs (not room names).
const AC_ROOMS = new Set([
  '5825567d-7db9-4cd8-9985-4abaf7832502',
  '47a9cb5d-6730-44c2-a720-98bc0f6d3b39',
  'f79a1f75-e848-46a3-8651-d362a554fecc',
]);
export const isAcRoom = roomId => AC_ROOMS.has(roomId);
export const AC_MONTHLY_RENT = 9000;
export const STANDARD_MONTHLY_RENT = 7500;
const ELITE_G3 = 'c3cc0ddf-8d1a-4bfa-b807-f8e044d47763';

export function defaultMonthlyRent(roomId, plan) {
  if (roomId === ELITE_G3) return 8000;
  if (roomId ? isAcRoom(roomId) : plan === 'ac') return AC_MONTHLY_RENT;
  return STANDARD_MONTHLY_RENT;
}
