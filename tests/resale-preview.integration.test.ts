import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app';
import { signAccessToken } from '../src/services/auth.service';
import { calculateFeeBreakdown } from '../src/services/payout.service';

test('seller preview uses settlement fees and both listing routes reject fractional cents', async () => {
  const app = await buildApp();
  const id = randomUUID();
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: id, email: id + '@example.test', role: 'user' }) };
  const url = '/marketplace/resale-preview';
  try {
    assert.equal((await app.inject({ method: 'POST', url, payload: { askingPrice: 12 } })).statusCode, 401);
    for (const askingPrice of [0.01, 12.34, 99999999.99]) {
      const response = await app.inject({ method: 'POST', url, headers, payload: { askingPrice } });
      assert.deepEqual(response.json(), { askingPrice, currency: 'USD', ...calculateFeeBreakdown(askingPrice) });
    }
    for (const askingPrice of [0, -1, 1.001, 100000000]) {
      for (const path of [url, '/marketplace/listings', '/tickets/' + id + '/list']) {
        const payload = path.endsWith('/listings') ? { ticketId: id, askingPrice } : { askingPrice };
        assert.equal((await app.inject({ method: 'POST', url: path, headers, payload })).statusCode, 400, path);
      }
    }
  } finally {
    await app.close();
  }
});
