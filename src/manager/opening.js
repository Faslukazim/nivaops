export const OPENING_HEADERS = [
  'kind','property_id','as_of','reference','stay_key','occupancy_id','booking_id','bed_id',
  'name','phone','join_on','rent_paise','anchor_day','next_due_on','starts_on','ends_before','due_on','amount_paise',
];

export function parseOpeningCsv(text) {
  const values = [];
  let fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') {
      field += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === ',') {
      fields.push(field);
      field = '';
    } else if (!quoted && char === '\n') {
      values.push([...fields,field]);
      field = '';
      fields = [];
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (quoted) throw new Error('Check the unclosed quote in the CSV.');
  if (field || fields.length) values.push([...fields,field]);
  const [header, ...input] = values.filter(row => row.some(cell => cell.trim()));
  if (!header || !input.length) throw new Error('Choose a CSV with a header and at least one opening record.');
  const names = header.map(header => header.trim());
  for (const required of ['kind','property_id','as_of','reference']) {
    if (!names.includes(required)) throw new Error(`Missing the ${required} column.`);
  }
  if (new Set(names).size !== names.length || names.some(name => !OPENING_HEADERS.includes(name))) {
    throw new Error('Use the supplied template columns without duplicates.');
  }
  if (input.length > 500) throw new Error('Import no more than 500 records in one batch.');
  return input.map((row,index) => {
    if (row.length !== names.length) throw new Error(`Row ${index + 2} has the wrong number of columns.`);
    const record = Object.fromEntries(names.map((name,i) => [name,row[i].trim()]).filter(([,value]) => value));
    if (!['stay','rent','deposit','advance'].includes(record.kind)) throw new Error(`Row ${index + 2} has an unrecognised record kind.`);
    if (!record.as_of || !record.reference || !record.property_id) throw new Error(`Row ${index + 2} needs a property, snapshot date and source reference.`);
    return record;
  });
}

export async function openingRequestId(rows) {
  const bytes = new TextEncoder().encode(JSON.stringify(rows));
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]
    .map(byte => byte.toString(16).padStart(2,'0')).join('');
  return `${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`;
}
