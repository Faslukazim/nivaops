import {askReason} from './financialControls';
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

export async function manage(payload) {
  const {data,error}=await supabase.rpc('manage_reservation',{payload});
  if(error) throw error;
  return Array.isArray(data)?data[0]:data;
}

export async function cancelBooking(bookingId, bedId) {
  const {data:b,error}=await supabase.from('bookings').select('*').eq('id',bookingId).single();
  if(error) throw error;
  const reason=askReason('Cancel booking');
  const amount=window.prompt('Refund approved out of ₹'+b.advance_amount+' (record payout separately)');
  if(!reason || !amount?.trim() || !Number.isFinite(Number(amount))) throw Error('Cancellation stopped.');
  return manage({action:'cancel',id:bookingId,bed:bedId,expected:b.advance_amount,payment:Number(amount),reason});
}

export function saveFutureBooking(f, original) {
  return manage({action:'save', id:f.bookingId||f.requestId,original,room:f.roomId,bed:f.bedId,
    details:f.admissionDetails||{},name:f.name,phone:f.phone,joining:f.joinDate,rent:f.monthlyRent,fee:f.admissionFee,deposit:f.depositAmount,
    due:f.rentDueDay,expected:f.advanceAmount,payment:f.payment,method:f.receipt.method,reference:f.receipt.reference,
    accepted:!!f.receipt.accepted,verified:f.verified,submissionAt:f.submissionAt,submit:f.submitPayment,reason:f.reason,history:f.history});
}
