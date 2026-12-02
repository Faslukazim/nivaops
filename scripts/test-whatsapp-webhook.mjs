import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import webhook from '../api/whatsapp/webhook.js';

const config = {
  VERCEL_ENV: 'preview',
  WHATSAPP_WEBHOOK_MODE: 'test',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'synthetic-verify-value',
  WHATSAPP_APP_SECRET: 'synthetic-app-secret',
  WHATSAPP_TEST_WABA_ID: '1001',
  WHATSAPP_TEST_PHONE_NUMBER_ID: '2002',
};
const saved = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
const endpoint = 'https://preview.example.invalid/api/whatsapp/webhook';
const verification = new URLSearchParams({
  'hub.mode': 'subscribe',
  'hub.challenge': '001234',
  'hub.verify_token': config.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
});
const event = (waba = '1001', phone = '2002') => ({
  id: waba,
  changes: [{
    field: 'messages',
    value: {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: phone },
      contacts: [{ profile: { name: 'Synthetic Contact' }, wa_id: '000000000000' }],
      messages: [{ id: 'synthetic-message', from: '000000000000', text: { body: 'Synthetic text — नमस्ते' } }],
      statuses: [{ id: 'synthetic-status', status: 'delivered' }],
    },
  }],
});
const rawEvent = (entries = [event()]) =>
  JSON.stringify({ object: 'whatsapp_business_account', entry: entries }, null, 2);

function signature(body, secret = config.WHATSAPP_APP_SECRET) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

function post(body, proof = signature(body), headers = {}) {
  return new Request(endpoint, { method: 'POST', body, headers: { 'x-hub-signature-256': proof, ...headers } });
}

before(() => Object.assign(process.env, config));
after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('returns the challenge exactly and disables caching', async () => {
  const response = await webhook.fetch(new Request(`${endpoint}?${verification}`));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '001234');
  assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('rejects the wrong token, missing challenge and wrong mode', async () => {
  for (const [key, value] of [
    ['hub.verify_token', 'wrong'],
    ['hub.challenge', ''],
    ['hub.mode', 'unsubscribe'],
  ]) {
    const query = new URLSearchParams(verification);
    query.set(key, value);
    assert.equal((await webhook.fetch(new Request(`${endpoint}?${query}`))).status, 403);
  }
});

test('keeps the callback disabled in production and without complete preview settings', async () => {
  try {
    process.env.VERCEL_ENV = 'production';
    assert.equal((await webhook.fetch(new Request(`${endpoint}?${verification}`))).status, 404);
    assert.equal((await webhook.fetch(post(rawEvent()))).status, 404);
    process.env.VERCEL_ENV = 'preview';
    delete process.env.WHATSAPP_TEST_WABA_ID;
    assert.equal((await webhook.fetch(post(rawEvent()))).status, 404);
  } finally {
    Object.assign(process.env, config);
  }
});

test('accepts exact signed bytes and logs only aggregate counts for the test assets', async context => {
  const log = context.mock.method(console, 'info', () => {});
  const raw = rawEvent([event('1234'), event('1001', '8888'), event()]);
  const response = await webhook.fetch(post(raw, signature(raw)));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'OK');
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [
    ['whatsapp.test.delivery', { messages: 1, statuses: 1 }],
  ]);
});

test('acknowledges a signed callback for other assets without recording it', async context => {
  const log = context.mock.method(console, 'info', () => {});
  const response = await webhook.fetch(post(rawEvent([event('1234'), event('1001', '8888')])));
  assert.equal(response.status, 200);
  assert.equal(log.mock.callCount(), 0);
});

test('rejects unsigned, malformed and tampered requests before logging', async context => {
  const log = context.mock.method(console, 'info', () => {});
  const raw = rawEvent();
  const forged = signature(raw, 'a-different-app-secret');
  const changed = raw.replace('Synthetic text', 'Different text');
  for (const request of [new Request(endpoint, { method: 'POST', body: raw }),
    post(raw, 'sha256=short'), post(raw, forged), post(changed, signature(raw))]) {
    assert.equal((await webhook.fetch(request)).status, 401);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('fails safely on signed malformed JSON and bounds the streamed request body', async () => {
  const badJson = '{"partial":';
  assert.equal((await webhook.fetch(post(badJson))).status, 400);
  const payload = 'x'.repeat(512 * 1024 + 1);
  assert.equal((await webhook.fetch(post(payload))).status, 413);
  assert.equal((await webhook.fetch(post('x', signature('x'), { 'content-length': String(payload.length) }))).status, 413);
});

test('rejects unsupported HTTP methods', async () => {
  const response = await webhook.fetch(new Request(endpoint, { method: 'PUT' }));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, POST');
});
