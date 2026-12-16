import { bookingPaymentsForMonth } from '../utils/financialEngine.js';
import { supabase, hasSupabaseConfig } from '../lib/supabase';

export async function fetchBookings(propertyId) {
  if (!hasSupabaseConfig) return [];
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('property_id', propertyId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function fetchBookingsForMonth(propertyId, yearMonth) {
  if (!hasSupabaseConfig) return [];
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('property_id', propertyId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  if (!yearMonth) return data || [];
  return (data || []).filter(b => bookingPaymentsForMonth(b, yearMonth).length > 0);
}

export async function createBooking(propertyId, _organizationId, { roomId, bedId, name, phone, advanceAmount, expectedJoinDate, receipt }) {
  if (!hasSupabaseConfig) return null;

  // Always resolve org from the property to avoid null org_id RLS failures
  const { data: prop, error: propErr } = await supabase
    .from('properties')
    .select('organization_id')
    .eq('id', propertyId)
    .single();
  if (propErr) throw propErr;

  const { data, error } = await supabase
    .from('bookings')
    .insert({
      property_id: propertyId,
      organization_id: prop.organization_id,
      room_id: roomId,
      bed_id: bedId,
      name,
      phone: phone || '',
      advance_amount: advanceAmount || 0,
      advance_receipt: advanceAmount > 0 ? receipt : null,
      expected_join_date: expectedJoinDate || null,
      status: 'pending',
    })
    .select()
    .single();
  if (error) throw error;

  const { error: bedError } = await supabase
    .from('beds')
    .update({ status: 'reserved' })
    .eq('id', bedId);
  if (bedError) throw bedError;

  return data;
}

export async function cancelBooking(bookingId, bedId) {
  if (!hasSupabaseConfig) return;
  const { error: bookingError } = await supabase
    .from('bookings')
    .update({ status: 'cancelled' })
    .eq('id', bookingId);
  if (bookingError) throw bookingError;

  if (bedId) {
    const { error: bedError } = await supabase
      .from('beds')
      .update({ status: 'available' })
      .eq('id', bedId);
    if (bedError) throw bedError;
  }
}

export async function saveFutureBooking(form, originalBed) {
  const { data, error } = await supabase.rpc('save_booking_receipt', {
    p_accept: Boolean(form.receipt?.accepted),
    p_method: form.receipt?.method || 'UPI',
    p_reference: form.receipt?.reference || null,
    p_expected: form.advanceAmount,
    p_payment: form.payment,
    p_id: form.bookingId || form.requestId,
    p_original_bed: originalBed,
    p_room: form.roomId,
    p_bed: form.bedId,
    p_join: form.joinDate,
    p_name: form.name,
    p_phone: form.phone,
    p_rent: form.monthlyRent,
    p_fee: form.admissionFee,
    p_deposit: form.depositAmount,
    p_due: form.rentDueDay,
  });
  if (error) throw error;
  return Array.isArray(data) ? data[0] : data;
}
