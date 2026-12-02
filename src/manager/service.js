import { supabase } from '../lib/supabase';

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

export async function fetchManagerSettings(organizationId) {
  const { data, error } = await supabase.from('manager_settings').select('*')
    .eq('organization_id', organizationId).maybeSingle();
  if (error?.code === '42P01' || error?.code === 'PGRST205') return { available: false, enabled: false };
  if (error) throw error;
  return { available: true, enabled: false, ...data };
}

export function managerCommand(organizationId, action, data, requestId = crypto.randomUUID()) {
  return rpc('manager_command', { p_org: organizationId, p_key: requestId, p_action: action, p_data: data });
}

export function getManagerRoster(organizationId, propertyId) {
  return rpc('manager_snapshot', { p_org: organizationId, p_property: propertyId });
}

export async function loadManagerWork(organizationId, propertyId, through) {
  await managerCommand(organizationId, 'generate_rent', { property_id: propertyId, through });
  const [roster, bills, payables, leads] = await Promise.all([
    getManagerRoster(organizationId, propertyId),
    rpc('manager_bills', { p_org: organizationId, p_property: propertyId }),
    rpc('manager_payable_list', { p_org: organizationId }),
    supabase.from('manager_leads').select('*').eq('organization_id', organizationId).order('follow_up_on', { nullsFirst: false }),
  ]);
  if (leads.error) throw leads.error;
  return { ...roster, bills, payables, leads: leads.data };
}

export function getManagerReport(organizationId, propertyId, month) {
  return rpc('manager_report', { p_org: organizationId, p_property: propertyId || null, p_month: `${month}-01` });
}

export async function getRecurring(organizationId) {
  const { data, error } = await supabase.from('manager_recurring').select('*').eq('organization_id', organizationId).order('due_day');
  if (error) throw error;
  return data;
}

export function previewManagerAnchor(organizationId, occupancyId, from, next, day) {
  return rpc('manager_anchor_preview', {
    p_org: organizationId, p_stay: occupancyId, p_from: from, p_next: next, p_day: Number(day),
  });
}

export async function getManagerPostings(organizationId, propertyId, from, until) {
  const query = supabase.from('manager_postings').select('*')
    .eq('organization_id', organizationId).gte('occurred_on',from).lt('occurred_on',until)
    .order('occurred_on',{ ascending:false }).order('recorded_at',{ ascending:false });
  if (propertyId) query.eq('property_id',propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
