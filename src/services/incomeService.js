import { stayBOrg, storeStaybStaffId } from '../lib/staybDriveId';
import { supabase } from '../lib/supabase';

export const RENT_CYCLE_ADJUSTMENT_CATEGORY='Rent cycle adjustment';
export async function fetchTenantRentAdjustments(tenantId){
 if(!tenantId||!supabase)return [];
 const {data,error}=await supabase.from('income_records')
  .select('id,category,amount,date,note,short_stay_receipt_method,short_stay_receipt_reference')
  .eq('tenant_id',tenantId).eq('category',RENT_CYCLE_ADJUSTMENT_CATEGORY).is('reversed_at',null)
  .order('date',{ascending:false}).order('id');
 if(error)throw error;
 return data??[];
}

export const INCOME_CATEGORIES = ['Food', 'Laundry', 'Guest Stay', 'Parking', 'Miscellaneous'];

export async function fetchIncomeRecords(propertyId, month) {
  const start = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('income_records')
    .select('*')
    .eq('property_id', propertyId).is('reversed_at',null)
    .gte('date', start)
    .lte('date', end)
    .order('date', { ascending: false });
  if (error) throw error;
  return data;
}

export async function addIncomeRecord(propertyId, organizationId, record, photoFile) {
  if (record.type === 'day_guest' && photoFile) {
    if (organizationId === stayBOrg) {
      const { name, phone, date, days, daily_rate, note } = record;
      const result = await storeStaybStaffId('day_guest', propertyId, photoFile, {name,phone,date,days,daily_rate,note});
      if (!result?.record) throw new Error('Could not save the Day Guest ID and payment.');
      return result.record;
    }
    const { path } = await uploadIdPhoto(organizationId, crypto.randomUUID(), photoFile);
    record = { ...record, id_photo_url: path };
  }
  const { data, error } = await supabase
    .from('income_records')
    .insert({ ...record, property_id: propertyId, organization_id: organizationId })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function attachTenantId(orgId, tenantId, file) {
  if (orgId === stayBOrg) {
    const result = await storeStaybStaffId('tenant', tenantId, file);
    if (!result?.path) throw new Error('Could not attach the tenant ID.');
    return result.path;
  }
  const { path } = await uploadIdPhoto(orgId, tenantId, file);
  await saveTenantIdPhoto(tenantId, path);
  return path;
}

async function uploadIdPhoto(orgId, entityId, file) {
  const ext = file.name.split('.').pop() || 'jpg';
  const path = `${orgId}/${entityId}.${ext}`;
  const { error } = await supabase.storage.from('tenant-photos').upload(path, file, { upsert: true });
  if (error) throw error;
  const { data: signed, error: signErr } = await supabase.storage
    .from('tenant-photos')
    .createSignedUrl(path, 60 * 60 * 24 * 365);
  if (signErr) throw signErr;
  return { path, signedUrl: signed.signedUrl };
}

export async function getIdPhotoUrl(path) {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from('tenant-photos')
    .createSignedUrl(path, 60 * 60);
  if (error) return null;
  return data.signedUrl;
}

async function saveTenantIdPhoto(tenantId, photoPath) {
  const { error } = await supabase
    .from('tenants')
    .update({ id_photo_url: photoPath })
    .eq('id', tenantId);
  if (error) throw error;
}
