import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { 'check-subscription': { type: 'boolean', default: false } } });
const version = process.env.WHATSAPP_GRAPH_VERSION;
const token = process.env.WHATSAPP_TEST_ACCESS_TOKEN;
const phoneId = process.env.WHATSAPP_TEST_PHONE_NUMBER_ID;
const expectedNumber = digits(process.env.WHATSAPP_TEST_DISPLAY_NUMBER);
const businessNumber = digits(process.env.WHATSAPP_EXCLUDED_BUSINESS_NUMBER);

function digits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function requireId(value, label) {
  if (!/^[0-9]+$/.test(value ?? '')) throw new Error(`Enter the Meta test ${label} ID from API Setup.`);
}

async function getGraph(path, fields) {
  const url = new URL(`https://graph.facebook.com/${version}/${path}`);
  if (fields) url.searchParams.set('fields', fields);
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error) {
    const code = Number.isInteger(payload?.error?.code) ? ` (Meta code ${payload.error.code})` : '';
    throw new Error(`Graph read failed with HTTP ${response.status}${code}. Verify the test token and its asset access.`);
  }
  return payload;
}

try {
  if (!/^v\d+\.\d+$/.test(version ?? '') || !token) {
    throw new Error('Set the Graph version from the Meta API Setup example and a temporary test token.');
  }
  requireId(phoneId, 'phone number');
  if (!businessNumber || !expectedNumber || expectedNumber === businessNumber) {
    throw new Error('Enter the Meta-assigned test display number and the existing business number to exclude.');
  }

  const phone = await getGraph(phoneId, 'id,display_phone_number');
  if (phone?.id !== phoneId || digits(phone.display_phone_number) !== expectedNumber) {
    throw new Error('Graph did not return the configured Meta-assigned test phone number.');
  }
  console.log('PASS Graph API read for the Meta test phone number.');

  if (values['check-subscription']) {
    const wabaId = process.env.WHATSAPP_TEST_WABA_ID;
    const appId = process.env.WHATSAPP_TEST_APP_ID;
    requireId(wabaId, 'WhatsApp Business Account');
    requireId(appId, 'app');
    const result = await getGraph(`${wabaId}/subscribed_apps`);
    if (!result?.data?.some(app => (app.whatsapp_business_api_data?.id ?? app.id) === appId)) {
      throw new Error('The configured test app was not found in the test WABA subscriptions.');
    }
    console.log('PASS test app appears in the test WABA subscriptions.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
