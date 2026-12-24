import { test } from 'node:test';
import assert from 'node:assert/strict';

test('configured Resend transport sends the message and rejects a failed delivery', async (t) => {
  process.env.RESEND_API_KEY = 'test-api-key';
  process.env.EMAIL_FROM = 'Tick3t <mail@example.test>';
  const { sendEmail } = await import('../src/lib/email');
  const message = { to: 'recipient@example.test', subject: 'Tick3t', html: '<p>Test delivery</p>' };
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 200 }));
  await sendEmail(message);
  const call = request.mock.calls[0].arguments as unknown as [string, RequestInit];
  assert.equal(call[0], 'https://api.resend.com/emails');
  assert.equal(call[1].method, 'POST');
  assert.equal(new Headers(call[1].headers).get('authorization'), 'Bearer test-api-key');
  assert.deepEqual(JSON.parse(String(call[1].body)), { from: process.env.EMAIL_FROM, ...message });
  request.mock.mockImplementation(async () => new Response('{}', { status: 403 }));
  await assert.rejects(sendEmail(message), /HTTP 403/);
});
