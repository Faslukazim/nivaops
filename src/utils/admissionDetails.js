// Read only the paperwork already assigned to this stay; never match by phone/name.
const stayBOrg = 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const fields = [
  ['room','Room on form'],['email','Email'],['address','Permanent address'],
  ['admissionDate','Joining date on form'],['rentDate','Rent date on form'],
  ['bloodGroup','Blood group'],['occupation','Work or studies'],
  ['institution','Company / institute'],['title','Job title / course'],
  ['emergencyInstitution','Emergency contact’s company / institute'],['health','Medical notes'],
]
export function admissionDisplayFields(row) {
  const value = v => typeof v === 'string' && v.trim() && v !== 'Not collected'
  const outer = [['full_name','Name on form'],['phone','WhatsApp'],['emergency_name','Emergency contact'],['emergency_phone','Emergency number']]
    .flatMap(([key,label]) => value(row?.[key]) ? [[label,row[key]]] : [])
  return [...outer,...fields.flatMap(([key,label]) => value(row?.intake?.[key]) ? [[label,row.intake[key]]] : [])]
}

export async function fetchAdmissionDetails(client, {tenantId, stayId, propertyId}) {
  if (![tenantId,stayId,propertyId].every(id => typeof id === 'string' && uuid.test(id))) return []
  // Revalidate the exact active occupancy with existing RLS and scope before querying paperwork.
  const {data:stay,error:stayError} = await client.from('occupancies')
    .select('id,tenant_id,property_id,status,properties!inner(organization_id,is_demo)')
    .eq('id',stayId).eq('tenant_id',tenantId).eq('property_id',propertyId).eq('status','active').maybeSingle()
  if (stayError) throw stayError
  if (!stay || stay.id !== stayId || stay.tenant_id !== tenantId || stay.property_id !== propertyId ||
      stay.status !== 'active' || stay.properties?.organization_id !== stayBOrg || stay.properties.is_demo === true) return []
  // Verify original-assignment provenance even for legacy data where a tenant may
  // have multiple occupancies. The old form has no explicit stay UUID, so do not
  // attribute it to the current stay in that case; it remains available in history.
  const {count,error:countError} = await client.from('occupancies')
    .select('id',{count:'exact',head:true}).eq('tenant_id',tenantId)
  if (countError) throw countError
  const originalAssignedToStay = count === 1
  // Original monthly assignment uses the form UUID as the tenant UUID. A returning tenant
  // gets a new tenant UUID. Explicit paperwork links instead use the selected occupancy UUID.
  // Existing owner/manager RLS denies public, staff and other organisations. No file IDs or digests.
  const {data,error} = await client.from('stayb_monthly_admissions')
    .select('id,full_name,phone,emergency_name,emergency_phone,submitted_at,intake,linked_stay_id,linked_at')
    .not('submitted_at','is',null)
    .or(originalAssignedToStay ? `and(id.eq.${tenantId},linked_stay_id.is.null),linked_stay_id.eq.${stayId}` : `linked_stay_id.eq.${stayId}`)
    .order('submitted_at',{ascending:false})
  if (error) throw error
  // Defensive response scope check; RLS and the server filter are the actual access boundary.
  return (data||[]).filter(row => row.submitted_at && uuid.test(row.id) &&
    (row.linked_stay_id === stayId || (originalAssignedToStay && row.id === tenantId && row.linked_stay_id == null)))
}
