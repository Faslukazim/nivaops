import { supportsStayBEnquiries } from '../utils/enquiryMatches';
import { supabase } from '../lib/supabase';

export async function fetchProperties(organizationId) {
  let query = supabase
    .from('properties')
    .select('id, name, total_beds, address, status, is_demo, upi_id, organization_id, city, is_listed, locality, listing_description, cover_photo_url, gender_preference, amenities, whatsapp_number')
    .eq('status', 'active');
  if(organizationId) query=query.eq('organization_id',organizationId);
  const { data, error } = await query.order('name');
  if (error) throw error;
  return data;
}

export async function updatePropertyName(propertyId, name) {
  const { error } = await supabase
    .from('properties')
    .update({ name: name.trim() })
    .eq('id', propertyId);
  if (error) throw error;
}

export async function updateRoomNumber(roomId, roomNumber) {
  const { error } = await supabase
    .from('rooms')
    .update({ room_number: roomNumber.trim() })
    .eq('id', roomId);
  if (error) throw error;
}

export async function fetchPropertyArchiveCounts(propertyId) {
  const [tenants, rooms] = await Promise.all([
    supabase.from('occupancies').select('id', { count: 'exact', head: true }).eq('property_id', propertyId).eq('status', 'active'),
    supabase.from('rooms').select('id', { count: 'exact', head: true }).eq('property_id', propertyId).eq('status', 'active'),
  ]);
  if (tenants.error || rooms.error) throw tenants.error || rooms.error;
  if (tenants.count == null || rooms.count == null) throw new Error('Could not verify property counts.');
  return { tenants: tenants.count, rooms: rooms.count };
}

export async function archiveProperty(propertyId) {
  const { error, count } = await supabase
    .from('properties')
    .update({ status: 'inactive' }, { count: 'exact' })
    .eq('id', propertyId)
    .eq('status', 'active');
  if (error) throw error;
  if (count !== 1) throw new Error('Property was not archived. Refresh and try again.');
}

export async function createProperty(organizationId, name) {
  const { data, error } = await supabase
    .from('properties')
    .insert({ name: name.trim(), organization_id: organizationId, status: 'active' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function createRoom(propertyId, { roomNumber, beds }) {
  const bedCount = Number(beds) || 1;
  const cleanRoomNumber = String(roomNumber).trim();

  try {
    const { data, error } = await supabase.rpc('create_room_with_beds', {
      p_property_id: propertyId,
      p_room_number: cleanRoomNumber,
      p_bed_count: bedCount,
    });
    if (!error && data) {
      return { ...data.room, beds: data.beds || [] };
    }
    if (error && error.code === '23505') {
      throw new Error(`Room "${cleanRoomNumber}" already exists in this property.`);
    }
    console.warn('RPC create_room_with_beds error, falling back to direct insert:', error?.message);
  } catch (rpcErr) {
    if (rpcErr.message && rpcErr.message.includes('already exists')) throw rpcErr;
    console.warn('create_room_with_beds RPC threw, using fallback:', rpcErr.message);
  }

  // Fallback: direct table insert into rooms & beds
  const { data: newRoom, error: roomErr } = await supabase
    .from('rooms')
    .insert({
      property_id: propertyId,
      room_number: cleanRoomNumber,
      capacity: bedCount,
      status: 'active',
    })
    .select()
    .single();

  if (roomErr) {
    if (roomErr.code === '23505') {
      throw new Error(`Room "${cleanRoomNumber}" already exists in this property.`);
    }
    throw roomErr;
  }

  const bedsToInsert = Array.from({ length: bedCount }, (_, i) => ({
    room_id: newRoom.id,
    bed_number: String(i + 1),
    status: 'available',
  }));

  const { data: createdBeds, error: bedsErr } = await supabase
    .from('beds')
    .insert(bedsToInsert)
    .select();

  if (bedsErr) {
    console.error('Error creating beds for room:', bedsErr);
  }

  return { ...newRoom, beds: createdBeds || [] };
}

export async function deleteRoom(roomId) {
  const { error } = await supabase.from('rooms').update({ status: 'inactive' }).eq('id', roomId);
  if (error) throw error;
}

export async function deleteBed(bedId) {
  const { error } = await supabase.from('beds').delete().eq('id', bedId);
  if (error) throw error;
}

export async function updatePropertyUpiId(propertyId, upiId) {
  const { error } = await supabase
    .from('properties')
    .update({ upi_id: upiId || null })
    .eq('id', propertyId);
  if (error) throw error;
}

const pendingRoomReads = new Map();
export function fetchRoomsWithBeds(propertyId) {
  if (pendingRoomReads.has(propertyId)) return pendingRoomReads.get(propertyId);
  const request = fetchRoomsWithBedsInternal(propertyId).finally(() => pendingRoomReads.delete(propertyId));
  pendingRoomReads.set(propertyId, request);
  return request;
}
async function fetchRoomsWithBedsInternal(propertyId) {
  const { data, error } = await supabase
    .from('rooms')
    .select(`
      id,
      room_number,
      capacity,
      status,
      beds (
        id,
        bed_number,
        status
      )
    `)
    .eq('property_id', propertyId)
    .eq('status', 'active')
    .order('room_number');
  if (error) throw error;
  return data;
}

export async function fetchRoomsWithOccupants(propertyId, { includePayments = true } = {}) {
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
  const todayFields = `
    id, room_number, status,
    beds (id, bed_number, status, occupancies (id, status, notice_end_date, tenant:tenants(id, name, status)))
  `;
  const roomQuery = supabase
    .from('rooms')
    .select(includePayments ? `
      id,
      room_number,
      capacity,
      status,
      beds (
        id,
        bed_number,
        status,
        occupancies (
          id,
          monthly_rent,
          admission_fee,
          move_in_collection,
          booking_id,
          booking_advance,
          payment_status,
          payment_date,
          start_date,
          status,
          notice_end_date, notice_deposit_action, rent_due_day, extension_from, extension_no_food, extension_daily_rate,
          deposit_amount,
          deposit_pre_accounted,
          deposit_status,
          tenant:tenants (
            id,
            name,
            phone,
            status
          )
        )
      )
    ` : todayFields)
    .eq('property_id', propertyId)
    .eq('status', 'active')
    .order('room_number');
  if (!includePayments) roomQuery.eq('beds.occupancies.status', 'active');
  const bookingQuery = supabase
    .from('bookings')
    .select('*')
    .eq('property_id', propertyId)
    .eq('status', 'pending');
  const paymentQuery = includePayments ? supabase
    .from('payment_records')
    .select('id, occupancy_id, month, due_day, status, amount, partial_total, amount_collected, paid_at, installments, deduction_reason, occupancy:occupancies!inner(property_id)')
    .eq('occupancy.property_id', propertyId)
    .eq('month', month) : Promise.resolve({ data: [], error: null });
  const shortQuery = supportsStayBEnquiries(propertyId)
    ? supabase.from('stayb_short_stays').select('id,bed_id,guest_name,expected_checkout,source_request_id,meal_included').eq('property_id', propertyId).is('checked_out_at',null)
    : Promise.resolve({data:[],error:null});
  const [{ data, error }, { data: bookings, error: bookingsError }, { data: payments, error: paymentError }, {data:shortStays,error:shortError}] = await Promise.all([roomQuery, bookingQuery, paymentQuery, shortQuery]);
  if (shortError) throw shortError;
  const shortByBed = new Map((shortStays??[]).map(stay=>[stay.bed_id,stay]));
  if (error) throw error;

  // Sort rooms by floor (G→F→S→T→…) then by numeric part within each floor
  const FLOOR_ORDER = { G: 0, F: 1, S: 2, T: 3, FO: 4 };
  function roomSortKey(rn) {
    const s = String(rn);
    const asNum = parseInt(s, 10);
    if (!isNaN(asNum) && String(asNum) === s) return [98, asNum, 0];
    const m = s.match(/^([A-Za-z]+)(\d+)$/);
    if (!m) return [99, 0, s];
    const floor = m[1].toUpperCase();
    const num = parseInt(m[2], 10);
    const pri = FLOOR_ORDER[floor] ?? 50 + floor.charCodeAt(0);
    return [pri, num];
  }
  data.sort((a, b) => {
    const [ap, an] = roomSortKey(a.room_number);
    const [bp, bn] = roomSortKey(b.room_number);
    return ap !== bp ? ap - bp : an - bn;
  });

  if (bookingsError) throw bookingsError;
  const pendingByBed = Object.fromEntries((bookings ?? []).filter(b => b.status === 'pending').map(b => [b.bed_id, b]));

  if (paymentError) throw paymentError;
  const paymentByOccupancy = new Map(payments.map(payment => [payment.occupancy_id, payment]));

  // Normalize: attach active occupancy + booking directly to each bed
  return data.map(room => ({
    ...room,
    beds: room.beds
      .sort((a, b) => Number(a.bed_number) - Number(b.bed_number))
      .map(bed => {
        const activeOcc = bed.occupancies?.find(
          o => o.status === 'active' && o.tenant?.status === 'active'
        );
        return {
          ...bed,
          occupancy: activeOcc ?? null,
          rentPayment: paymentByOccupancy.get(activeOcc?.id) ?? null,
          tenant: activeOcc?.tenant ? {
            ...activeOcc.tenant,
            bookingAdvance: Number(activeOcc.booking_advance || 0),
            bookingId: activeOcc.booking_id || null,
          } : null,
          booking: pendingByBed[bed.id] ?? null,
          shortStay: shortByBed.get(bed.id) ?? null,
        };
      }),
  }));
}