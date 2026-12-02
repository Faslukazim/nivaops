import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { env } from 'node:process';

const BODY_LIMIT = 512 * 1024;
const META_ID = /^[0-9]+$/;
const SIGNATURE = /^sha256=([0-9a-f]{64})$/i;

function text(body, status, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

function testConfig() {
  if (env.WHATSAPP_WEBHOOK_MODE !== 'test' || !['preview', 'development'].includes(env.VERCEL_ENV)) return null;
  const verifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  const appSecret = env.WHATSAPP_APP_SECRET;
  const wabaId = env.WHATSAPP_TEST_WABA_ID;
  const phoneId = env.WHATSAPP_TEST_PHONE_NUMBER_ID;
  if (!verifyToken || !appSecret || !META_ID.test(wabaId ?? '') || !META_ID.test(phoneId ?? '')) return null;
  return { verifyToken, appSecret, wabaId, phoneId };
}

function matchesToken(supplied, expected) {
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(supplied), hash(expected));
}

function verifyCallback(request, verifyToken) {
  const query = new URL(request.url).searchParams;
  const mode = query.get('hub.mode');
  const challenge = query.get('hub.challenge');
  const token = query.get('hub.verify_token');
  if (mode !== 'subscribe' || !challenge || challenge.length > 256 ||
      !token || token.length > 256 || !matchesToken(token, verifyToken)) {
    return text('Forbidden', 403);
  }
  return text(challenge, 200);
}

async function readBoundedBody(request) {
  if (Number(request.headers.get('content-length')) > BODY_LIMIT) return null;
  if (!request.body) return Buffer.alloc(0);

  const chunks = [];
  let length = 0;
  const reader = request.body.getReader();
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      length += next.value.byteLength;
      if (length > BODY_LIMIT) {
        await reader.cancel();
        return null;
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}

async function receiveEvent(request, config) {
  const signature = SIGNATURE.exec(request.headers.get('x-hub-signature-256') ?? '');
  if (!signature) return text('Unauthorized', 401);

  let raw;
  try {
    raw = await readBoundedBody(request);
  } catch {
    return text('Unreadable request body', 400);
  }
  if (raw === null) return text('Payload Too Large', 413);

  // Meta signs the bytes on the wire. Parse JSON only after authenticating them.
  const expected = createHmac('sha256', config.appSecret).update(raw).digest();
  if (!timingSafeEqual(Buffer.from(signature[1], 'hex'), expected)) return text('Unauthorized', 401);

  let payload;
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return text('Invalid JSON', 400);
  }
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return text('OK', 200);

  let messages = 0;
  let statuses = 0;
  for (const entry of payload.entry) {
    if (entry?.id !== config.wabaId || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = change?.value;
      if (change?.field !== 'messages' || value?.messaging_product !== 'whatsapp' ||
          value.metadata?.phone_number_id !== config.phoneId) continue;
      messages += Array.isArray(value.messages) ? value.messages.length : 0;
      statuses += Array.isArray(value.statuses) ? value.statuses.length : 0;
    }
  }

  // Delivery logs are counts only. There is no inbox, database write or auto-reply.
  if (messages || statuses) console.info('whatsapp.test.delivery', { messages, statuses });
  return text('OK', 200);
}

export default {
  async fetch(request) {
    const config = testConfig();
    if (!config) return text('Not Found', 404);
    if (request.method === 'GET') return verifyCallback(request, config.verifyToken);
    if (request.method === 'POST') return receiveEvent(request, config);
    return text('Method Not Allowed', 405, { allow: 'GET, POST' });
  },
};
