import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';
import { processPayout } from '../src/services/payout.service';

test('withdrawal retries share one receipt, reject stale balances and isolate accounts', async () => {
  const app = await buildApp();
  const users = await Promise.all([0, 1].map(() => prisma.user.create({
    data: { email: randomUUID() + '@example.test', organizerProfile: { create: {} } },
  })));
  const [owner, other] = users;
  const headers = (user = owner) => ({
    authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'organizer' }),
  });
  const balance = async (user = owner) => (await app.inject({ url: '/account/balance', headers: headers(user) })).json();
  const submit = (key: string, changes = {}, user = owner, url = '/account/payouts') =>
    app.inject({ method: 'POST', url, headers: headers(user),
      payload: { amount: 10.25, method: 'bank_transfer', notes: 'Bank test instructions', requestKey: key, ...changes } });
  try {
    const original = await balance();
    await prisma.payment.createMany({ data: users.map(user => ({
      userId: user.id, recipientId: user.id, amount: 100, recipientAmount: 100, currency: 'USD',
      status: 'completed', paymentMethod: 'bank_transfer',
    })) });
    const { requestKey } = await balance();
    assert.notEqual((await balance(other)).requestKey, requestKey);
    assert.equal((await submit(original.requestKey)).statusCode, 409);
    assert.equal((await submit(requestKey, {}, other)).statusCode, 409);
    assert.equal((await submit(requestKey, { amount: 100.01 })).statusCode, 400);
    assert.equal((await submit(requestKey, { notes: '' }, owner, '/organizers/me/payouts/request')).statusCode, 400);
    const results = await Promise.all([
      submit(requestKey), submit(requestKey, {}, owner, '/organizers/me/payouts/request'), submit(requestKey),
    ]);
    for (const result of results) {
      assert.ok([200, 201].includes(result.statusCode), result.body);
      assert.equal(result.json().id, results[0].json().id);
      assert.equal(result.json().notes, undefined);
    }
    const id = results[0].json().id;
    assert.equal((await submit(requestKey)).json().id, id);
    assert.equal((await submit(requestKey, { amount: 11 })).statusCode, 409);
    assert.equal((await submit(requestKey, { notes: 'Other destination' })).statusCode, 409);
    assert.equal((await balance()).available, 89.75);
    assert.equal((await balance(other)).available, 100);
    const history = await app.inject({ url: '/account/payouts', headers: headers() });
    assert.match(String(history.headers['cache-control']), /no-store/);
    assert.equal(history.json().payouts.length, 1);
    assert.ok(!history.body.includes('Bank test instructions'));
    assert.deepEqual((await app.inject({ url: '/account/payouts', headers: headers(other) })).json().payouts, []);
    await processPayout(id, { action: 'mark_failed' });
    assert.equal((await submit(requestKey)).json().status, 'failed');
    assert.equal((await balance()).available, 100);
    await assert.rejects(processPayout(id, { action: 'mark_completed' }), { statusCode: 409 });
    const next = (await balance()).requestKey;
    assert.notEqual(next, requestKey);
    const race = await Promise.all([submit(next), submit(next, { amount: 20 })]);
    assert.deepEqual(race.map(row => row.statusCode).sort(), [201, 409]);
    const second = race.find(row => row.statusCode === 201)!.json();
    const resolved = await Promise.allSettled([
      processPayout(second.id, { action: 'mark_completed' }),
      processPayout(second.id, { action: 'mark_failed' }),
    ]);
    assert.equal(resolved.filter(row => row.status === 'fulfilled').length, 1);
  } finally {
    const ids = users.map(user => user.id);
    await prisma.payout.deleteMany({ where: { recipientId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  }
});
