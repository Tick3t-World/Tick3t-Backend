import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('Command Center requires current administrator privileges and an explicit allowlist', async () => {
  const app = await buildApp();
  const email = `command-center-${randomUUID()}@example.test`;
  const admin = await prisma.user.create({ data: { email, role: { create: { role: 'admin' } } } });
  const oldAllowlist = process.env.COMMAND_CENTER_STAFF_IDS;
  const token = signAccessToken({ sub: admin.id, email, role: 'admin' });
  const overview = () => app.inject({
    url: '/admin/command-center/overview',
    headers: { authorization: 'Bearer ' + token },
  });
  try {
    process.env.COMMAND_CENTER_STAFF_IDS = '';
    assert.equal((await overview()).statusCode, 403);
    process.env.COMMAND_CENTER_STAFF_IDS = admin.id;
    const allowed = await overview();
    assert.equal(allowed.statusCode, 200, allowed.body);
    assert.equal(allowed.headers['cache-control'], 'no-store');
    assert.ok(Number.isInteger(allowed.json().users));
    assert.ok(Array.isArray(allowed.json().completedPayments));
    await prisma.userRole.update({ where: { userId: admin.id }, data: { role: 'user' } });
    assert.equal((await overview()).statusCode, 403);
  } finally {
    if (oldAllowlist === undefined) delete process.env.COMMAND_CENTER_STAFF_IDS;
    else process.env.COMMAND_CENTER_STAFF_IDS = oldAllowlist;
    await app.close();
    await prisma.user.delete({ where: { id: admin.id } });
    await prisma.$disconnect();
  }
});
