import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('support conversations are private, retry-safe and restricted to designated current admins', async () => {
  const prior = process.env.SUPPORT_STAFF_IDS;
  const app = await buildApp();
  const users = await Promise.all(['user', 'user', 'admin', 'admin'].map(role => prisma.user.create({
    data: { email: randomUUID() + '@example.test', role: { create: { role: role as 'user' | 'admin' } } },
  })));
  const call = (index: number, path: string, payload?: object) => app.inject({
    method: payload ? 'POST' : 'GET', url: '/support/' + path,
    headers: { authorization: 'Bearer ' + signAccessToken({ sub: users[index].id,
      email: users[index].email, role: index >= 2 ? 'admin' : 'user' }) },
    ...(payload && { payload }),
  });
  const msg = { topic: 'bug', body: 'Missing ticket details', clientKey: randomUUID() };
  const path = 'inbox/' + users[0].id;
  try {
    process.env.SUPPORT_STAFF_IDS = '';
    assert.equal((await app.inject({ url: '/support/me' })).statusCode, 401);
    assert.equal((await call(0, 'me')).json().available, false);
    assert.equal((await call(0, 'me', msg)).statusCode, 503);
    process.env.SUPPORT_STAFF_IDS = users[2].id;
    assert.equal((await call(2, path, msg)).statusCode, 404);
    assert.equal((await call(0, 'me', { ...msg, userId: users[1].id })).statusCode, 400);
    const sent = await Promise.all([call(0, 'me', msg), call(0, 'me', msg)]);
    assert.ok(sent.every(r => r.statusCode === 200), sent[0].body);
    assert.equal(sent[0].json().id, sent[1].json().id);
    assert.equal((await call(0, 'me', { ...msg, body: 'Changed' })).statusCode, 409);
    assert.equal((await call(1, path)).statusCode, 403);
    assert.deepEqual((await call(1, 'me')).json().messages, []);
    assert.equal((await call(3, 'inbox')).statusCode, 403);
    assert.ok((await call(2, 'inbox')).json().threads.some((row: any) => row.userId === users[0].id));
    assert.equal((await call(2, path)).json().messages.length, 1);
    const reply = await call(2, path, { ...msg, body: 'Please check your Vault.' });
    assert.equal(reply.statusCode, 200);
    const mine = await call(0, 'me');
    assert.match(String(mine.headers['cache-control']), /no-store/);
    assert.deepEqual(mine.json().messages.map((m: any) => m.fromStaff), [false, true]);
    assert.ok(!mine.body.includes(users[2].id));
    assert.equal((await call(0, 'me?before=' + reply.json().id)).json().messages.length, 1);
    await prisma.userRole.update({ where: { userId: users[2].id }, data: { role: 'user' } });
    assert.equal((await call(2, path)).statusCode, 403);
    assert.equal((await call(0, 'me')).json().available, false);
  } finally {
    if (prior === undefined) delete process.env.SUPPORT_STAFF_IDS;
    else process.env.SUPPORT_STAFF_IDS = prior;
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    await app.close();
  }
});
