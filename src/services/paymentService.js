import {askReason} from './financialControls';
import { canGenerateRent, validateCollection } from '../utils/rentPolicy';
import { hasSupabaseConfig, supabase } from '../lib/supabase';
import { dateInIndia, receiptTimestamp } from '../utils/receiptDate';
import { fetchTenants } from './tenantService';
import { calculateMoveInFinancials } from '../utils/financialEngine';

function localRecordsFromTenants(tenants) {
  return tenants.map(t => ({
    id: `local-${t.id}`,
    tenantId: t.id,
    name: t.name,
    phone: t.phone,
    roomNumber: t.roomNumber,
    bedNumber: t.bedNumber,
    amount: (t.balance != null && t.balance > 0) ? t.balance : t.monthlyRent,
    // Use explicit rentDueDay; fall back to joinDate day for old localStorage data
    dueDay: t.rentDueDay ?? (t.joinDate ? Number(t.joinDate.slice(8, 10)) : 1),
    status: t.paymentStatus === 'Paid' ? 'paid' : 'unpaid',
    paidAt: t.paymentDate || null,
    amountCollected: t.amountCollected || null,
    deductionReason: t.deductionReason || null,
    bookingAdvance: t.bookingAdvance || 0,
    isMoveInMonth: Boolean(t.joinDate && String(t.joinDate).slice(0, 7) === new Date().toISOString().slice(0, 7)),
  }));
}

const pendingEnsures = new Map();
export function ensurePaymentRecords(propertyId, yearMonth) {
  if (!canGenerateRent(yearMonth)) return Promise.resolve();
  const key = JSON.stringify([propertyId, yearMonth]);
  if (pendingEnsures.has(key)) return pendingEnsures.get(key);
  const request = ensurePaymentRecordsInternal(propertyId, yearMonth).finally(() => pendingEnsures.delete(key));
  pendingEnsures.set(key, request);
  return request;
}

async function ensurePaymentRecordsInternal(propertyId, yearMonth) {
  if (!hasSupabaseConfig) return;

  const query = supabase
    .from('occupancies')
    .select('id, property_id, tenant_id, booking_advance, monthly_rent, rent_due_day, payment_status, payment_date, start_date, admission_fee, deposit_amount, deposit_pre_accounted')
    .eq('status', 'active')
    .lte('start_date', dateInIndia());
  if (propertyId) query.eq('property_id', propertyId);

  const { data: occupancies, error } = await query;
  if (error) throw error;
  if (!occupancies?.length) return;

  const records = occupancies.map(occ => {
    const isMoveInMonth = occ.start_date && String(occ.start_date).slice(0, 7) === yearMonth;
    let recAmount = Number(occ.monthly_rent || 0);
    const bookingAdv = Number(occ.booking_advance || 0);

    // Include move-in charges even when no advance was paid.
    if (isMoveInMonth) {
      const fin = calculateMoveInFinancials({
        monthlyRent: occ.monthly_rent,
        admissionFee: occ.admission_fee,
        depositAmount: occ.deposit_pre_accounted ? 0 : occ.deposit_amount,
        bookingAdvance: bookingAdv,
        paymentStatus: 'Unpaid',
      });
      recAmount = fin.remainingDueToCollect;
    }

    // If occupancy was already marked Paid for this month (e.g. via Rooms/Dashboard
    // before Finance tab was first opened), initialise the record as paid so the
    // Finance page stays in sync even when the payment_records row didn't exist yet.
    const paidThisMonth = occ.payment_status === 'Paid'
      && occ.payment_date
      && String(occ.payment_date).slice(0, 7) === yearMonth;
    return {
      property_id:  occ.property_id,
      tenant_id:    occ.tenant_id,
      occupancy_id: occ.id,
      month:        yearMonth,
      amount:       recAmount,
      due_day:      occ.rent_due_day ?? 1,
      status:       paidThisMonth ? 'paid' : 'unpaid',
      paid_at:      paidThisMonth ? new Date().toISOString() : null,
    };
  });

  const { error: upsertError } = await supabase
    .from('payment_records')
    .upsert(records, { onConflict: 'occupancy_id,month', ignoreDuplicates: true });
  if (upsertError) throw upsertError;
}

export async function fetchPaymentRecords(propertyId, yearMonth, { includeFormer = false } = {}) {
  if (!hasSupabaseConfig) {
    const tenants = await fetchTenants(propertyId);
    return localRecordsFromTenants(tenants);
  }

  // Active rent follows the stay. Accounting reports retain the original receipt property.
  const followStay = !includeFormer && yearMonth === dateInIndia().slice(0, 7);
  const query = supabase
    .from('payment_records')
    .select('*, tenant:tenants(name, phone, status), occupancy:occupancies' + (followStay ? '!inner' : '') + '(property_id, monthly_rent, rent_due_day, status, admission_fee, deposit_amount, start_date, booking_advance, room:rooms(room_number), bed:beds(bed_number))')
    .eq('month', yearMonth);
  if (propertyId) query.eq(followStay ? 'occupancy.property_id' : 'property_id', propertyId);

  const { data, error } = await query;
  if (error) throw error;

  // Exclude vacated tenants — occupancy ended or tenant archived after move-out
  const active = includeFormer ? data : data.filter(r => r.occupancy?.status === 'active' && r.tenant?.status === 'active');

  return active.map(r => ({
    id: r.id,
    tenantId: r.tenant_id,
    name: r.tenant?.name ?? '—',
    phone: r.tenant?.phone ?? '',
    roomNumber: r.occupancy?.room?.room_number ?? '—',
    bedNumber: r.occupancy?.bed?.bed_number ?? '—',
    partialTotal: Number(r.partial_total || 0),
    installments: r.installments || [],
    method: r.receipt_method, reference: r.receipt_reference,
    amount: Number(r.amount ?? 0),
    amountCollected: r.amount_collected != null ? Number(r.amount_collected) : null,
    deductionReason: r.deduction_reason ?? null,
    // due_day is stamped at record creation from rent_due_day; use it directly
    dueDay: r.due_day,
    status: r.status,
    paidAt: r.paid_at,
    bookingAdvance: Number(r.occupancy?.booking_advance || 0),
    isMoveInMonth: Boolean(r.occupancy?.start_date && String(r.occupancy.start_date).slice(0, 7) === yearMonth),
  }));
}

export async function fetchRentReceipts(propertyId, yearMonth) {
  const [year, month] = yearMonth.split('-').map(Number);
  const boundary = offset => new Date(Date.UTC(year, month - 1 + offset, 1, 0, -330)).toISOString();
  if (!hasSupabaseConfig) {
    return localRecordsFromTenants(await fetchTenants(propertyId)).filter(
      record => record.status === 'paid' && record.paidAt
        && new Date(record.paidAt) >= new Date(boundary(0))
        && new Date(record.paidAt) < new Date(boundary(1)),
    );
  }
  const { data, error } = await supabase.from('payment_records')
    .select('id,tenant_id,amount,amount_collected,status,paid_at,month,deduction_reason,receipt_method,receipt_reference,tenant:tenants(name)')
    .eq('property_id', propertyId).eq('status', 'paid')
    .gte('paid_at', boundary(0)).lt('paid_at', boundary(1));
  if (error) throw error;
  const { data: partials, error: partialError } = await supabase.from('payment_records')
    .select('id,tenant_id,month,installments,tenant:tenants(name)')
    .eq('property_id',propertyId).gt('partial_total',0);
  if (partialError) throw partialError;
  const entries = partials.flatMap(row => row.installments.filter(entry =>
    dateInIndia(new Date(entry.at)).startsWith(yearMonth)).map(entry => ({
      id:entry.id, tenant_id:row.tenant_id, name:row.tenant?.name, month:row.month,
      status:'paid', paidAt:entry.at, amount:Number(entry.amount), amountCollected:Number(entry.amount),
      method:entry.method, reference:entry.reference,
    })));
  return entries.concat(data.map(record => ({ ...record, method:record.receipt_method, reference:record.receipt_reference, name: record.tenant?.name ?? 'Unknown tenant', paidAt: record.paid_at, deductionReason: record.deduction_reason, amountCollected: record.amount_collected })));
}

export async function updatePaymentRecordAmount(recordId, amount) {
  if (!hasSupabaseConfig || !recordId || amount == null) return;
  const num = Number(amount);
  if (num <= 0) return;
  const { error } = await supabase
    .from('payment_records')
    .update({ amount: num })
    .eq('id', recordId)
    .neq('status', 'paid');
  if (error) console.error('updatePaymentRecordAmount failed:', error);
}

export async function markRecordPaid(recordId, expectedAmount, amountCollected, deductionReason, receiptDate, receipt) {
  validateCollection(expectedAmount, amountCollected, receipt.partial ? 'partial' : deductionReason);
  const paidAt = receiptTimestamp(receiptDate);
  if (!hasSupabaseConfig) throw new Error('Connect to the database before recording a receipt.');
  const { data, error } = await supabase.rpc('collect_rent_payment', {
    bill:recordId, expected:expectedAmount, received:amountCollected, receipt_at:paidAt,
    method:receipt.method, reference_text:receipt.reference, keep_due:receipt.partial, reason:deductionReason,
  });
  if (error) throw error;
  return data;
}

export async function markTenantRecordPaid(tenantId, yearMonth, amountCollected, deductionReason) {
  if (!hasSupabaseConfig) return;
  const { error } = await supabase
    .from('payment_records')
    .update({
      status: 'paid',
      paid_at: new Date().toISOString(),
      amount_collected: amountCollected ?? null,
      deduction_reason: deductionReason || null,
    })
    .eq('tenant_id', tenantId)
    .eq('month', yearMonth);
  if (error) throw error;
}

export async function markRecordUnpaid(record) {
  const {error}=await supabase.rpc('reverse_rent_receipt',{
    bill:record.id,expected_at:record.paidAt||record.paid_at,explanation:askReason('Reverse rent payment')
  });
  if(error)throw error;
}

/**
 * Sync occupancy.payment_status when a record is marked paid/unpaid via Finance tab.
 * Keeps Dashboard counts consistent with Finance page counts.
 */
export async function fetchTenantPaymentHistory(tenantId, limit = 12) {
  if (!hasSupabaseConfig) return [];
  const { data, error } = await supabase
    .from('payment_records')
    .select('month, amount, amount_collected, deduction_reason, status, paid_at, due_day, installments, partial_total, receipt_method, receipt_reference')
    .eq('tenant_id', tenantId)
    .order('month', { ascending: false })
    .limit(limit);
  if (error) return [];
  return data;
}

// Resolves the current month's payment_records row for a tenant, creating
// it first if it doesn't exist yet. Used by PaymentLinkBtn so it can be
// dropped in anywhere (Tenants, Rooms, Dashboard) without every caller
// having to already know the record id.
export async function fetchCurrentMonthPaymentRecord(propertyId, tenantId) {
  if (!hasSupabaseConfig) return null;
  const yearMonth = dateInIndia().slice(0, 7);

  let { data, error } = await supabase
    .from('payment_records')
    .select('id, amount, paid_at, payment_link, status, occupancy:occupancies!inner(property_id)')
    .eq('occupancy.property_id', propertyId)
    .eq('tenant_id', tenantId)
    .eq('month', yearMonth)
    .maybeSingle();
  if (error) throw error;

  if (!data) {
    await ensurePaymentRecords(propertyId, yearMonth);
    ({ data, error } = await supabase
      .from('payment_records')
      .select('id, amount, paid_at, payment_link, status, occupancy:occupancies!inner(property_id)')
      .eq('occupancy.property_id', propertyId)
      .eq('tenant_id', tenantId)
      .eq('month', yearMonth)
      .maybeSingle());
    if (error) throw error;
  }
  return data;
}

export async function syncOccupancyPaymentStatus(tenantId, status) {
  if (!hasSupabaseConfig) return;
  // Occupancy tracks the billing cycle; payment_records.paid_at is the receipt date.
  const patch = status === 'Paid'
    ? { payment_status: 'Paid', payment_date: dateInIndia() }
    : { payment_status: 'Unpaid', payment_date: null };
  const { error } = await supabase
    .from('occupancies')
    .update(patch)
    .eq('tenant_id', tenantId)
    .eq('status', 'active');
  if (error) throw error;
  return { paymentStatus: status, paymentDate: patch.payment_date ?? '' };
}

export async function correctUnpaidRecordDue(record, value) {
  const amount=Math.round(Number(value)*100)/100;
  if(!Number.isFinite(amount)||amount<=0)throw new Error('Invalid rent charge');
  const {data,error}=await supabase.from('payment_records').update({amount,correction_reason:askReason('Correct rent bill')}).eq('id',record.id).eq('status',record.status).neq('status','paid').eq('amount',record.amount).select('id').single();
  if(error||!data)throw error||new Error('Rent charge changed');
  return amount;
}
