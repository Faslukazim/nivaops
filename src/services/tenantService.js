import {askReason} from './financialControls';
import { addExpense } from './financeService';
import { dateInIndia } from '../utils/receiptDate';
import { hasSupabaseConfig, supabase } from '../lib/supabase';
import { calculateMoveInFinancials } from '../utils/financialEngine';

const STORAGE_KEY = 'stayb-tenants';

const starterTenants = [
  {
    id: 'sample-1',
    name: 'Aarav Nair',
    phone: '919876543210',
    roomNumber: '01',
    bedNumber: '1',
    monthlyRent: 6500,
    joinDate: '2026-05-01',
    paymentStatus: 'Paid',
    paymentDate: '2026-06-03',
    depositAmount: 6500,
    depositStatus: 'held',
  },
  {
    id: 'sample-2',
    name: 'Meera Khan',
    phone: '919812345678',
    roomNumber: '02',
    bedNumber: '2',
    monthlyRent: 7000,
    joinDate: '2026-04-18',
    paymentStatus: 'Unpaid',
    paymentDate: '',
    depositAmount: 0,
    depositStatus: 'none',
  },
];

function readLocalTenants() {
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (!saved) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(starterTenants));
    return starterTenants;
  }
  return JSON.parse(saved);
}

function writeLocalTenants(tenants) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tenants));
}

function toUiTenant(occupancy) {
  const monthlyRent = Number(occupancy.monthly_rent ?? 0);
  const admissionFee = Number(occupancy.admission_fee ?? 0);
  const depositAmount = Number(occupancy.deposit_amount ?? 0);
  const bookingAdvance = Number(occupancy.booking_advance ?? 0);

  const fin = calculateMoveInFinancials({
    monthlyRent,
    admissionFee,
    depositAmount,
    bookingAdvance,
    amountCollected: occupancy.amount_collected,
    paymentStatus: occupancy.payment_status,
    depositStatus: occupancy.deposit_status,
  });

  return {
    id: occupancy.tenant.id,
    occupancyId: occupancy.id,
    previousStayId: occupancy.previous_stay_id,
    propertyId: occupancy.property_id,
    roomId: occupancy.room_id,
    bedId: occupancy.bed_id,
    name: occupancy.tenant.name,
    phone: occupancy.tenant.phone,
    roomNumber: occupancy.room?.room_number ?? 'Unassigned',
    bedNumber: occupancy.bed?.bed_number ?? '-',
    monthlyRent: fin.breakdown.rent,
    joinDate: occupancy.tenant.join_date,
    rentDueDay: occupancy.rent_due_day ?? null,
    paymentStatus: occupancy.payment_status,
    paymentDate: occupancy.payment_date ?? '',
    paidBillMonth: occupancy.paid_bill_month ?? null,
    depositAmount: fin.breakdown.depositAmount,
    depositStatus: fin.depositStatus,
    depositPreAccounted: occupancy.deposit_pre_accounted ?? false,
    depositSettledAt: occupancy.deposit_settled_at ?? null,
    admissionFee: fin.breakdown.admissionFee,
    totalCharges: fin.totalCharges,
    totalPaid: fin.totalPaid,
    balance: fin.balance,
    remainingDueToCollect: fin.remainingDueToCollect,
    moveInCollection: fin.totalCharges,
    bookingAdvance: fin.bookingAdvance,
    bookingId: occupancy.booking_id ?? null,
    id_photo_url: occupancy.tenant.id_photo_url ?? null,
    extensionFrom:occupancy.extension_from, extensionNoFood:occupancy.extension_no_food,
    noticeEndDate: occupancy.notice_end_date ?? null,
    noticeDepositAction: occupancy.notice_deposit_action ?? null,
  };
}

async function fetchOccupancyByTenantId(tenantId) {
  const { data, error } = await supabase
    .from('occupancies')
    .select(`
      *,
      tenant:tenants(*),
      room:rooms(room_number),
      bed:beds(bed_number)
    `)
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .single();
  if (error) throw error;
  return data;
}

async function setBedStatus(bedId, status) {
  const { error } = await supabase.from('beds').update({ status }).eq('id', bedId);
  if (error) throw error;
}

// Advance notice does not end occupancy; checkout must be explicitly confirmed.
export async function giveVacateNotice(id, { endDate, renewal=null, noFood=false, depositAction = 'later' } = {}) {
  if (!hasSupabaseConfig) return id;
  const occupancy = await fetchOccupancyByTenantId(id);
  const { error } = await supabase
    .from('occupancies')
    .update({ notice_end_date: endDate, notice_deposit_action: depositAction, extension_from:renewal, extension_no_food:noFood })
    .eq('id', occupancy.id).eq('status', 'active').select('id').single();
  if (error) throw error;
  return id;
}

export async function cancelVacateNotice(id) {
  if (!hasSupabaseConfig) return id;
  const occupancy = await fetchOccupancyByTenantId(id);
  const { error } = await supabase
    .from('occupancies')
    .update({ notice_end_date: null, notice_deposit_action: null, extension_from:null, extension_no_food:false })
    .eq('id', occupancy.id);
  if (error) throw error;
  return id;
}

export async function fetchTenants(propertyId) {
  if (!hasSupabaseConfig) return readLocalTenants();

  const query = supabase
    .from('occupancies')
    .select(`
      *,
      tenant:tenants!inner(*),
      room:rooms(room_number),
      bed:beds(bed_number)
    `)
    .eq('status', 'active')
    .eq('tenant.status', 'active')
    .order('created_at', { ascending: false });

  if (propertyId) query.eq('property_id', propertyId);

  const { data, error } = await query;
  if (error) throw error;
  return data.map(toUiTenant);
}

export async function findStaysByPhone(propertyId, phone) {
  const { data, error } = await supabase.rpc('find_stays_by_phone', {
    p_property: propertyId, p_phone: phone,
  });
  if (error) throw error;
  return data;
}

export async function createTenant(tenant) {
  if (!hasSupabaseConfig) {
    const tenants = readLocalTenants();
    const newTenant = { ...tenant, id: crypto.randomUUID() };
    writeLocalTenants([newTenant, ...tenants]);
    return newTenant;
  }

  const { requestId = crypto.randomUUID(), previousStayId, ...input } = tenant;
  const depositAmount = Number(input.depositAmount ?? 0);
  const admissionFee = Number(input.admissionFee ?? 0);
  const { data: occupancy, error } = await supabase.rpc(previousStayId ? 'readmit_tenant' : 'admit_tenant', {
    ...(previousStayId && { p_previous: previousStayId }),
    p_request: requestId,
    p_input: {
      ...input,
      depositAmount,
      admissionFee,
      rentDueDay: input.rentDueDay ?? Math.min(Number(input.joinDate?.slice(8, 10) || 1), 28),
      moveInCollection: input.moveInCollection ?? (Number(input.monthlyRent) + admissionFee + depositAmount),
    },
  });
  if (error) throw error;
  return toUiTenant(occupancy);
}

export async function updateTenant(id, patch) {
  if (!hasSupabaseConfig) {
    const tenants = readLocalTenants();
    const updated = tenants.map((t) => (t.id === id ? { ...t, ...patch } : t));
    writeLocalTenants(updated);
    return updated.find((t) => t.id === id);
  }

  const currentOccupancy = await fetchOccupancyByTenantId(id);
  const tenantPatch = {};
  const occupancyPatch = {};

  if (patch.name !== undefined) tenantPatch.name = patch.name;
  if (patch.phone !== undefined) tenantPatch.phone = patch.phone;
  if (patch.joinDate !== undefined) {
    tenantPatch.join_date = patch.joinDate;
    occupancyPatch.start_date = patch.joinDate;
  }
  if (patch.monthlyRent !== undefined) occupancyPatch.monthly_rent = patch.monthlyRent;
  if (patch.rentDueDay !== undefined) occupancyPatch.rent_due_day = Number(patch.rentDueDay);
  if (patch.paymentStatus !== undefined) occupancyPatch.payment_status = patch.paymentStatus;
  if (patch.paymentDate !== undefined) occupancyPatch.payment_date = patch.paymentDate || null;
  if (patch.depositAmount !== undefined) occupancyPatch.deposit_amount = patch.depositAmount;
  if (patch.depositStatus !== undefined) occupancyPatch.deposit_status = patch.depositStatus;
  if (patch.admissionFee !== undefined) occupancyPatch.admission_fee = patch.admissionFee;
  if (patch.moveInCollection !== undefined) occupancyPatch.move_in_collection = patch.moveInCollection;

  if(['monthly_rent','admission_fee','deposit_amount'].some(key=>occupancyPatch[key]!=null && Number(occupancyPatch[key])!==Number(currentOccupancy[key])))
    occupancyPatch.correction_reason=askReason('Change rent or admission charges');
  if (patch.bedId && patch.bedId !== currentOccupancy.bed_id) {
    occupancyPatch.room_id = patch.roomId;
    occupancyPatch.bed_id = patch.bedId;
    await setBedStatus(currentOccupancy.bed_id, 'available');
    await setBedStatus(patch.bedId, 'occupied');
  }

  if (Object.keys(tenantPatch).length > 0) {
    const { error } = await supabase.from('tenants').update(tenantPatch).eq('id', id);
    if (error) throw error;
  }

  if (Object.keys(occupancyPatch).length > 0) {
    const { error } = await supabase
      .from('occupancies')
      .update(occupancyPatch)
      .eq('id', currentOccupancy.id);
    if (error) throw error;
  }

  return toUiTenant(await fetchOccupancyByTenantId(id));
}

export function returnDeposit(tenant) {
  return addExpense(tenant.propertyId,{category:'deposit_refund', amount:tenant.depositAmount,
    expenseDate:dateInIndia(),refundStay:tenant.occupancyId,receipt:tenant.refundReceipt});
}

export async function forfeitDeposit(stay) {
  const {error}=await supabase.from('occupancies')
    .update({correction_reason:askReason('Forfeit deposit'),deposit_status:'forfeited',deposit_settled_at:new Date().toISOString(),notice_deposit_action:'forfeited'})
    .eq('id',stay).eq('status','ended').eq('deposit_status','held').select('id').single();
  if(error)throw error;
}

export async function moveTenant(tenantId, { stayId, fromBedId, propertyId, roomId, bedId }) {
  if (!hasSupabaseConfig) throw new Error('Connect to your workspace to move a tenant.');
  const { error } = await supabase.rpc('transfer_tenant_bed', {
    p_stay: stayId, p_tenant: tenantId, p_from_bed: fromBedId,
    p_property: propertyId, p_room: roomId, p_bed: bedId,
  });
  if (error) throw error;
}

export async function fetchVacatedTenants(propertyId) {
  if (!hasSupabaseConfig) return [];
  const query = supabase
    .from('occupancies')
    .select(`
      *,
      tenant:tenants!inner(*),
      room:rooms(room_number),
      bed:beds(bed_number)
    `)
    .eq('status', 'ended')
    .neq('tenant.status', 'deleted')
    .order('end_date', { ascending: false })
    .limit(50);
  if (propertyId) query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data.map(o => ({
    ...toUiTenant(o),
    endDate: o.end_date ?? null,
    status: 'vacated',
  }));
}

// P4: Vacated tenants with deposit still pending
export async function fetchPendingDeposits(propertyId) {
  if (!hasSupabaseConfig) return [];
  const query = supabase
    .from('occupancies')
    .select(`*, tenant:tenants!inner(*), room:rooms(room_number), bed:beds(bed_number)`)
    .eq('status', 'ended')
    .eq('deposit_status', 'held')
    .gt('deposit_amount', 0)
    .neq('tenant.status', 'deleted')
    .order('end_date', { ascending: false })
    .limit(20);
  if (propertyId) query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data.map(o => ({ ...toUiTenant(o), endDate: o.end_date ?? null, status: 'vacated' }));
}

// Deposits settled (returned or forfeited) within a given month.
// Returned deposits are a cash-basis P&L expense (money leaving); forfeited
// deposits are income (money kept). Pre-accounted (legacy) deposits are
// excluded — that cash was already distributed in a prior period, so
// settling it now isn't a new income/expense event.
export async function fetchDepositSettlementsForMonth(propertyId, ym) {
  if (!hasSupabaseConfig) return [];
  const start = `${ym}-01T00:00:00.000Z`;
  const [y, m] = ym.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 1)).toISOString();
  const query = supabase
    .from('occupancies')
    .select('id, deposit_amount, deposit_status, deposit_settled_at')
    .in('deposit_status', ['returned', 'forfeited'])
    .eq('deposit_pre_accounted', false)
    .gte('deposit_settled_at', start)
    .lt('deposit_settled_at', end);
  if (propertyId) query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// P1: Tenants who vacated in the current calendar month
export async function fetchMovedOutThisMonth(propertyId) {
  if (!hasSupabaseConfig) return [];
  const ym = new Date().toISOString().slice(0, 7);
  const start = `${ym}-01`;
  const [y, m] = ym.split('-').map(Number);
  const end = new Date(y, m, 0).toISOString().slice(0, 10);
  const query = supabase
    .from('occupancies')
    .select(`*, tenant:tenants!inner(*), room:rooms(room_number), bed:beds(bed_number)`)
    .eq('status', 'ended')
    .neq('tenant.status', 'deleted')
    .gte('end_date', start)
    .lte('end_date', end)
    .order('end_date', { ascending: false });
  if (propertyId) query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data.map(o => ({ ...toUiTenant(o), endDate: o.end_date ?? null, status: 'vacated' }));
}

export async function vacateTenant(id, options) {
  if (!hasSupabaseConfig) throw new Error('Connect before settling a stay.');
  const {stay,endDate,depositAction,renewal,noFood,confirmed,rentReceipt,refundReceipt,expectedRent,expectedDeposit}=options;
  const {error}=await supabase.rpc('checkout_with_reason',{
    explanation:depositAction==='forfeited'?askReason('Forfeit deposit'):null,
    stay,resident:id,departure:endDate,decision:depositAction,renewal,no_food:noFood,
    confirmed,method:rentReceipt.method,ref:rentReceipt.reference||null,
    refund_method:refundReceipt.method,refund_ref:refundReceipt.reference||null,
    expected_rent:expectedRent,expected_deposit:expectedDeposit
  });
  if(error)throw error;
  return id;
}

// Reverses a vacate: reactivates the tenant's most recently ended occupancy
// and reclaims the bed, as long as nobody else has since moved into it.
// Deposit status from the vacate (returned/forfeited) is left as-is — the
// operator settles that manually if it needs correcting.
export async function undoVacate(id) {
  if (!hasSupabaseConfig) return id;
  const { data: occupancy, error: occFetchErr } = await supabase
    .from('occupancies')
    .select('id, bed_id, checkout_summary, deposit_status')
    .eq('tenant_id', id)
    .eq('status', 'ended')
    .order('end_date', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (occFetchErr) throw occFetchErr;
  if (!occupancy) throw new Error('No vacated occupancy found for this tenant.');

  if (occupancy.checkout_summary && (occupancy.checkout_summary.previous_bills || occupancy.checkout_summary.days || ['returned','adjusted','forfeited'].includes(occupancy.deposit_status))) throw new Error('Review the financial settlement before reopening this stay.');
  const { data: bed, error: bedFetchErr } = await supabase.from('beds').select('status').eq('id', occupancy.bed_id).single();
  if (bedFetchErr) throw bedFetchErr;
  if (bed.status !== 'available') throw new Error('That bed is occupied by another tenant now — move them first.');

  const { error: occErr } = await supabase
    .from('occupancies')
    .update({ status: 'active', end_date: null, notice_end_date: null, notice_deposit_action: null })
    .eq('id', occupancy.id);
  if (occErr) throw occErr;
  const { error: tenErr } = await supabase.from('tenants').update({ status: 'active' }).eq('id', id);
  if (tenErr) throw tenErr;
  await setBedStatus(occupancy.bed_id, 'occupied');
  return id;
}

export async function deleteTenant(id) {
  if (!hasSupabaseConfig) {
    writeLocalTenants(readLocalTenants().filter((t) => t.id !== id));
    return id;
  }

  // For ex-tenants the occupancy is already ended — just archive the tenant record.
  // For active tenants end the occupancy and free the bed first.
  const { data: activeOcc } = await supabase
    .from('occupancies')
    .select('id, bed_id')
    .eq('tenant_id', id)
    .eq('status', 'active')
    .maybeSingle();

  if (activeOcc) {
    const today = dateInIndia();
    const { error: occupancyError } = await supabase
      .from('occupancies')
      .update({ status: 'ended', end_date: today })
      .eq('id', activeOcc.id);
    if (occupancyError) throw occupancyError;
    await setBedStatus(activeOcc.bed_id, 'available');
  }

  const { error: tenantError } = await supabase
    .from('tenants')
    .update({ status: 'deleted' })
    .eq('id', id);
  if (tenantError) throw tenantError;

  return id;
}
