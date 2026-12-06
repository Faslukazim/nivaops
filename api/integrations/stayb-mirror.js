import { createSign } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { uuid, verifyReaders, snapshot, sheetWrites } from '../../server/staybMirror.js';

const google = 'https://www.googleapis.com/drive/v3/files/';
const sheets = 'https://sheets.googleapis.com/v4/spreadsheets/';
const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const MAX = 20000;

async function googleToken(email, privateKey) {
  const now = Math.floor(Date.now()/1000);
  const endpoint = 'https://oauth2.googleapis.com/token';
  const jwt = base64({alg:'RS256',typ:'JWT'}) + '.' + base64({iss:email,
    scope:'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly',aud:endpoint,iat:now,exp:now+300});
  const assertion = jwt + '.' + createSign('RSA-SHA256').update(jwt).end().sign(privateKey,'base64url');
  const res = await fetch(endpoint,{method:'POST',signal:AbortSignal.timeout(12000),body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion,
  })});
  if (!res.ok) throw Error('Google sync credentials could not be verified.');
  return (await res.json()).access_token;
}

async function readAll(makeQuery, order = 'id') {
  const result = [];
  for (let offset = 0; offset < MAX; offset += 500) {
    const { data, error } = await makeQuery().order(order).range(offset,offset+499);
    if (error || !data) throw Error('Could not read complete NivaOps data.');
    result.push(...data);
    if (data.length < 500) return result;
  }
  throw Error('Mirror size exceeded. Nothing was overwritten.');
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).json({error:'Use POST.'});
  const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return res.status(401).json({error:'Sign in to NivaOps first.'});
  const { VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:key,
    STAYB_MIRROR_ORG_ID:org,STAYB_MIRROR_SHEET_ID:file,
    STAYB_MIRROR_GOOGLE_SERVICE_ACCOUNT_JSON:googleConfig } = process.env;
  let email, secret;
  try {
    const google = JSON.parse(googleConfig ?? '{}');
    if (google.type === 'service_account' && typeof google.client_email === 'string'
      && google.client_email.endsWith('.iam.gserviceaccount.com') && typeof google.private_key === 'string') {
      email = google.client_email;
      secret = google.private_key;
    }
  } catch { /* Fail closed below, without reflecting credentials. */ }
  const properties = (process.env.STAYB_MIRROR_PROPERTY_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const people = (process.env.STAYB_MIRROR_APPROVED_EMAILS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!url || !key || !uuid(org) || !/^[A-Za-z0-9_-]+$/.test(file ?? '') || !email || !secret
    || properties.length !== 2 || !properties.every(uuid) || new Set(properties).size !== 2 || people.length !== 2) {
    return res.status(503).json({error:'Manual sync is not connected to Google Sheets yet.'});
  }
  const client = createClient(url,key,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const loggedIn = await client.auth.getUser(token);
    const u = loggedIn.data?.user;
    if (loggedIn.error || !u || !people.includes((u.email ?? '').toLowerCase())) return res.status(403).json({error:'This account cannot refresh the StayB mirror.'});
    const member = await client.from('memberships').select('role').eq('organization_id',org).eq('user_id',u.id).maybeSingle();
    if (member.error || !['owner','manager'].includes(member.data?.role)) return res.status(403).json({error:'Only a StayB owner or manager can refresh the mirror.'});

    const access = await googleToken(email,secret.replace(/\\n/g,'\n'));
    if (!access) throw Error('Google sync credentials could not be verified.');
    async function api(endpoint, options = {}) {
      const reply = await fetch(endpoint,{...options,signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+access,
        ...(options.body && {'Content-Type':'application/json'})}});
      if (!reply.ok) throw Error('Google rejected the refresh. Check the workbook connection.');
      return reply.json();
    }
    async function permissions() {
      const [share,meta] = await Promise.all([
        api(google+file+'/permissions?fields=nextPageToken,permissions(type,role,emailAddress,expirationTime)'),
        api(google+file+'?fields=driveId,capabilities(canShare,canEdit)'),
      ]);
      if (share.nextPageToken || meta.driveId || !meta.capabilities?.canShare || !meta.capabilities?.canEdit
        || !verifyReaders(share.permissions ?? [],people,email)) throw Error('Workbook access is not restricted to the approved accounts.');
    }
    await permissions();
    const [propertyRows,occupancies,payments,income,expenses,meta] = await Promise.all([
      readAll(() => client.from('properties').select('id,name').eq('organization_id',org).in('id',properties)),
      readAll(() => client.from('occupancies').select('id,property_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_settled_at,tenant:tenants!inner(id,name,phone,organization_id,id_photo_url),room:rooms(room_number),bed:beds(bed_number)')
        .in('property_id',properties).eq('tenant.organization_id',org)),
      readAll(() => client.from('payment_records').select('id,property_id,month,amount,amount_collected,paid_at,status').in('property_id',properties)),
      readAll(() => client.from('income_records').select('id,property_id,date,type,category,amount').eq('organization_id',org).or('property_id.is.null,property_id.in.('+properties.join(',')+')')),
      readAll(() => client.from('expenses').select('id,property_id,expense_date,category,amount').eq('organization_id',org).or('property_id.is.null,property_id.in.('+properties.join(',')+')')),
      api(sheets+file+'?fields=sheets(properties(sheetId,title,gridProperties))'),
    ]);
    if (propertyRows.length !== properties.length) throw Error('Could not verify both StayB properties.');
    const now = new Date().toISOString();
    const pages = snapshot({properties:propertyRows,occupancies,payments,income,expenses,now});
    const requests = sheetWrites(meta.sheets.map(s => s.properties),pages);
    await permissions();
    const result = await api(sheets+file+':batchUpdate',{method:'POST',body:JSON.stringify({requests})});
    if (result.replies?.length !== requests.length) throw Error('Refresh could not be confirmed. Check Sync Status.');
    return res.status(200).json({syncedAt:now});
  } catch (e) {
    const safe = /^(Google|Could not|Workbook|Mirror|Unexpected|Invalid|Missing|Refresh)/.test(e.message);
    return res.status(502).json({error:safe ? e.message : 'Refresh failed. The hourly mirror is unchanged.'});
  }
}
