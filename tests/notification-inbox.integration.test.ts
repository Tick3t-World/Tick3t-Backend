import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('inbox preferences, dismissal and read state survive refresh without touching other accounts or later arrivals', async () => {
  const app = await buildApp();
  const [owner, other] = await Promise.all([0, 1].map(() => prisma.user.create({
    data: { email: randomUUID() + '@example.test', profile: { create: { notificationPreferences: { resale: false } } } },
  })));
  const url = '/users/me/notifications';
  const auth = (user = owner) => ({ authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) });
  const inbox = async (user = owner) => (await app.inject({ url, headers: auth(user) })).json();
  const update = (action: string, ids: string[]) => app.inject({ method: 'POST', url: url + '/batch', headers: auth(), payload: { action, ids } });
  const add = (userId: string, type: 'ticket_purchased' | 'offer_received' | 'scan_flagged') =>
    prisma.notification.create({ data: { userId, type, title: type, body: type } });
  try {
    const first = await add(owner.id, 'ticket_purchased');
    const hidden = await add(owner.id, 'offer_received');
    const foreign = await add(other.id, 'ticket_purchased');
    const switched = await app.inject({
      method: 'POST', url: url + '/batch', headers: auth(other),
      payload: { action: 'dismiss', ids: [first.id], expectedAccount: owner.id },
    });
    assert.equal(switched.statusCode, 409);
    const initial = await inbox();
    assert.equal(initial.unreadCount, 1);
    assert.deepEqual(initial.notifications.map((n: any) => n.id), [first.id]);
    const later = await add(owner.id, 'scan_flagged');
    const page = await app.inject({ url: url + '?limit=1', headers: auth() });
    assert.equal(page.json().hasMore, true);
    assert.match(String(page.headers['cache-control']), /no-store/);
    assert.equal((await update('dismiss', Array(101).fill(first.id))).statusCode, 400);
    assert.equal((await update('dismiss', [first.id, foreign.id])).json().count, 1);
    assert.equal((await update('dismiss', [first.id])).json().count, 0);
    assert.equal((await inbox()).unreadCount, 1);
    assert.equal((await update('read', [later.id, foreign.id])).json().count, 1);
    assert.equal((await inbox(other)).unreadCount, 1);
    await app.inject({ method: 'POST', url: url + '/read-all', headers: auth(), payload: {} });
    await prisma.profile.update({ where: { id: owner.id }, data: { notificationPreferences: { resale: true } } });
    const restored = await inbox();
    assert.equal(restored.unreadCount, 1);
    assert.ok(restored.notifications.some((n: any) => n.id === hidden.id && !n.readAt));
    assert.ok(!restored.notifications.some((n: any) => n.id === first.id));
    assert.equal((await app.inject({ url: url + '/batch', method: 'POST', payload: {} })).statusCode, 401);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } });
    await app.close();
  }
});
