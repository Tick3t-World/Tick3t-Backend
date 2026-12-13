import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payoutNanotons, requestPayout, getBalance } from '../src/services/payout.service';
import prisma from '../src/lib/prisma';
import { randomUUID } from 'node:crypto';

test('TON payout requires an explicit positive conversion rate before reservation and approval', async () => {
  const prior = process.env.TON_PER_USD;
  const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test', profile: { create: {} } } });
  try {
    delete process.env.TON_PER_USD;
    await assert.rejects(requestPayout(user.id, { amount: 1, method: 'ton_wallet', requestKey: (await getBalance(user.id)).requestKey }), { statusCode: 503 });
    assert.equal(await prisma.payout.count({ where: { recipientId: user.id } }), 0);
    assert.throws(() => payoutNanotons('USD', '1.00'), { statusCode: 503 });
    for (const invalid of ['', '0', '0.000', '0.0000000001', '-5', '1abc', 'Infinity', '3e2']) {
      process.env.TON_PER_USD = invalid;
      assert.throws(() => payoutNanotons('USD', '1.00'), { statusCode: 503 });
    }
    process.env.TON_PER_USD = '0.123456789';
    assert.equal(payoutNanotons('USD', '1.50'), 185185184n);
    assert.throws(() => payoutNanotons('EUR', '1.50'), { statusCode: 400 });
  } finally {
    if (prior === undefined) delete process.env.TON_PER_USD;
    else process.env.TON_PER_USD = prior;
    await prisma.user.delete({ where: { id: user.id } });
  }
});
