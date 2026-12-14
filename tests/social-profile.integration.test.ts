import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import prisma from '../src/lib/prisma';
import { signAccessToken } from '../src/services/auth.service';

test('profile edits preserve simultaneous changes to other platforms and keep primary handles valid', async () => {
  const app = await buildApp();
  const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test', profile: { create: {} } } });
  const headers = { authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) };
  const url = '/users/me';
  const patch = (payload: object) => app.inject({ url, headers, method: 'PATCH', payload });
  const change = (platform: string, handle: string | null) => patch({ socialChange: { platform, handle } });
  const get = async () => (await app.inject({ url, headers })).json().profile;
  try {
    assert.equal((await patch({ primarySocial: 'twitter' })).statusCode, 409);
    assert.equal((await change('twitter', 'bad.name')).statusCode, 400);
    assert.equal((await change('other', 'name')).statusCode, 400);
    const edits = await Promise.all([change('instagram', 'one.name'), change('twitter', 'second')]);
    assert.deepEqual(edits.map(r => r.statusCode), [200, 200]);
    assert.deepEqual((await get()).socialHandles, { instagram: 'one.name', twitter: 'second' });
    assert.equal((await patch({ primarySocial: 'twitter' })).statusCode, 200);
    await change('instagram', null);
    assert.equal((await get()).primarySocial, 'twitter');
    await change('twitter', null);
    assert.equal((await get()).primarySocial, null);
    assert.deepEqual((await get()).socialHandles, {});
    assert.equal((await patch({ socialHandles: { instagram: 'legacy' }, primarySocial: 'instagram' })).statusCode, 200);
    assert.equal((await patch({ socialHandles: {} })).json().primarySocial, null);
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await app.close();
  }
});
