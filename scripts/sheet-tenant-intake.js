import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const headers = ['Name', 'Phone', 'Property', 'Room', 'Bed', 'Original join date', 'Monthly rent', 'Deposit held',
  'ID document link', 'Import status', 'NivaOps ID', 'Ready to import'];

const str = value => String(value ?? '').trim();

export function parseRow(row, { today, sheetId, org }) {
  if (str(row[11]).toUpperCase() !== 'TRUE' || str(row[10])) return null;
  const [p_name, phone, p_property, p_room, p_bed, p_join, rent, deposit, doc] = row.map(str);
  const digits = str(phone).replace(/[+()\s-]/g, '');
  const p_phone = digits.length === 10 ? '91' + digits : digits;
  if (!p_name || !p_property || !p_room || !p_bed) throw Error('Name, property, room and bed are required');
  if (!/^91[6-9]\d{9}$/.test(p_phone)) throw Error('Enter a valid Indian mobile number');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p_join) || isNaN(Date.parse(p_join)) ||
      new Date(p_join).toISOString().slice(0, 10) !== p_join || p_join > today)
    throw Error('Use the original joining date in YYYY-MM-DD format');
  const money = /^\d{1,10}(\.\d{1,2})?$/;
  if (!money.test(rent) || Number(rent) <= 0 || (deposit && !money.test(deposit)))
    throw Error('Enter positive monthly rent and a non-negative deposit, without currency symbols');
  if (doc) throw Error('Remove the document link and upload the ID privately in NivaOps');
  // Unchanged phone and original join date retain the same key across retries and row moves.
  const hash = createHash('sha256').update(JSON.stringify([sheetId, org, p_phone, p_join])).digest('hex');
  const p_intake = [hash.slice(0,8),hash.slice(8,12),'8'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-');
  return { p_org: org,p_intake,p_name,p_phone,p_property,p_room,p_bed,p_join,p_rent:Number(rent),p_deposit:Number(deposit || 0) };
}

export function restrictedTo(permissions, expectedEmails) {
  const expected = new Set(expectedEmails);
  return expected.size === 2 && permissions?.length === expected.size &&
    permissions.every(p => p.type === 'user' && p.emailAddress && expected.delete(p.emailAddress.toLowerCase())) &&
    expected.size === 0;
}

const TAB = "'Add Tenants'";
const grid = (from, to = from) => encodeURIComponent(TAB + '!' + from + (to === from ? '' : ':' + to));

async function request(url, { token, method = 'GET', body, extra }) {
  const res = await fetch(url, { method, signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + token, ...(body && {'Content-Type':'application/json'}), ...extra },
    body: body && JSON.stringify(body) });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    const msg = e?.message ?? '';
    const safe = ['Only an owner or manager can import tenants', 'Bed is not available',
      'An active tenant already uses this phone number', 'Property, room or bed not found. Match the labels in NivaOps',
      'Property, room or bed label is ambiguous', 'Check the name, Indian mobile number, join date, rent and deposit'];
    throw Error(safe.includes(msg) ? msg : 'Request failed (' + res.status + '); no details copied');
  }
  return res.json();
}

async function main() {
  const env = process.env;
  const apply = process.argv.includes('--apply-one');
  const { NIVAOPS_SHEET_ID: sheetId, NIVAOPS_ORG_ID: org, GOOGLE_ACCESS_TOKEN: google,
    NIVAOPS_SUPABASE_URL: sb, NIVAOPS_SUPABASE_PUBLISHABLE_KEY: key, NIVAOPS_USER_ACCESS_TOKEN: user } = env;
  const allowed = str(env.NIVAOPS_SHEET_ALLOWED_EMAILS).toLowerCase().split(',').map(str).filter(Boolean);
  if (!/^[\w-]+$/.test(sheetId ?? '') || !/^[\da-f-]{36}$/i.test(org ?? '') || !google || allowed.length !== 2)
    throw Error('Missing sheet, organization, OAuth token or approved account configuration');
  if (apply && (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(sb ?? '') || !key || !user))
    throw Error('Apply requires Supabase URL, public key and a signed-in owner or manager token');

  const auth = { token: google };
  const verify = async () => {
    const perms = await request('https://www.googleapis.com/drive/v3/files/' + sheetId +
      '/permissions?fields=nextPageToken,permissions(type,emailAddress)', auth);
    if (perms.nextPageToken || !restrictedTo(perms.permissions, allowed)) throw Error('Sheet permissions are not restricted to the approved accounts');
  };
  await verify();
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + sheetId + '/values/';
  const get = async (a,b) => (await request(base + grid(a,b) + '?valueRenderOption=FORMATTED_VALUE', auth)).values ?? [];
  const rows = await get('A1','L1001');
  if (headers.some((name,i) => rows[0]?.[i] !== name)) throw Error('Add Tenants tab header does not match the intake format');
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format();
  const ready = [];
  for (let i = 1; i < rows.length; i++) {
    try {
      const data = parseRow(rows[i],{today,sheetId,org});
      if (data) ready.push({row:i+1,data,original:rows[i]});
    } catch (err) {
      ready.push({row:i+1,error:err.message,original:rows[i]});
    }
  }
  if (!apply) {
    console.log(JSON.stringify({mode:'dry run',rows:ready.map(({row,error}) => ({row,status:error ?? 'Ready'}))}));
    return;
  }
  if (!ready.length) { console.log('No checked rows to import.'); return; }
  const entry = ready[0];
  const unchanged = async () => JSON.stringify((await get('A'+entry.row,'L'+entry.row))[0]) === JSON.stringify(entry.original);
  if (!await unchanged()) throw Error('The row changed during review. Run the dry run again.');
  await verify();
  const setResult = async (status, id = '') => {
    if (!await unchanged()) throw Error('The row changed before writeback. Review the original row before retrying.');
    await verify();
    await request(base + grid('J'+entry.row,'L'+entry.row) + '?valueInputOption=RAW', {
      ...auth, method:'PUT', body:{values:[[status,id,Boolean(!id)]]},
    });
    const saved = (await get('J'+entry.row,'L'+entry.row))[0] ?? [];
    if (saved[0] !== status || (id && (saved[1] !== id || saved[2] !== 'FALSE')))
      throw Error('Writeback could not be verified. Check the row before re-running.');
  };
  if (entry.error) {
    await setResult(entry.error);
    console.log('Row ' + entry.row + ': correction needed.');
    return;
  }
  let id;
  try {
    id = await request(sb.replace(/\/$/,'') + '/rest/v1/rpc/import_sheet_tenant',
      {token:user,extra:{apikey:key},method:'POST',body:entry.data});
  } catch (err) {
    await setResult(err.message);
    console.log('Row ' + entry.row + ': not confirmed; see Import status.');
    return;
  }
  if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) throw Error('Unexpected importer response');
  await setResult('Imported', id);
  console.log('Row ' + entry.row + ': imported and verified.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {console.error(err.message);process.exitCode=1});
}
