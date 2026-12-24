import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app';
import { config } from '../src/config';
import prisma from '../src/lib/prisma';
import { createOtc } from '../src/lib/onetimecode';

test('browser session rotates cookies, rejects foreign origins and revokes on logout', async () => {
  const app = await buildApp();
  const email = `browser-${randomUUID()}@example.test`;
  const origin = config.frontendUrl;
  const post = (url: string, payload: object, cookie?: string, requestOrigin = origin) =>
    app.inject({ method: 'POST', url, payload, headers: { origin: requestOrigin, ...(cookie ? {cookie} : {}) } });
  const cookieFrom = (value: string | string[] | undefined) => {
    assert.equal(typeof value, 'string');
    return (value as string).split(';')[0];
  };
  try {
    const denied = await post('/auth/web/register', {email, password:'Test-password-123', displayName:'Browser Test'}, undefined, 'https://foreign.example');
    assert.equal(denied.statusCode, 403);
    const registered = await post('/auth/web/register', {email, password:'Test-password-123', displayName:'Browser Test'});
    assert.equal(registered.statusCode, 201, registered.body);
    assert.ok(registered.json().accessToken);
    assert.equal(registered.json().refreshToken, undefined);
    const header = String(registered.headers['set-cookie']);
    for (const attribute of ['HttpOnly','Secure','SameSite=Strict','Path=/api/auth/web']) assert.ok(header.includes(attribute));
    const first = cookieFrom(registered.headers['set-cookie']);
    const renewed = await post('/auth/web/refresh', {}, first);
    assert.equal(renewed.statusCode, 200, renewed.body);
    const second = cookieFrom(renewed.headers['set-cookie']);
    assert.notEqual(first, second);
    assert.equal((await post('/auth/web/refresh', {}, first)).statusCode, 401);
    const me = await app.inject({url:'/users/me',headers:{authorization:'Bearer '+renewed.json().accessToken}});
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().email, email);
    assert.equal((await post('/auth/web/logout', {}, second)).statusCode, 200);
    assert.equal((await post('/auth/web/refresh', {}, second)).statusCode, 401);
  } finally {
    await app.close();
    await prisma.user.deleteMany({where:{email}});
    await prisma.$disconnect();
  }
});

test('web OAuth exchange checks origin, sets a browser session and consumes the code once', async () => {
  const app = await buildApp();
  const code = createOtc('test-access', 'test-refresh');
  const exchange = (origin: string) => app.inject({
    method: 'POST',
    url: '/auth/web/exchange',
    headers: { origin },
    payload: { code },
  });
  try {
    assert.equal((await exchange('https://foreign.example')).statusCode, 403);
    const exchanged = await exchange(config.frontendUrl);
    assert.equal(exchanged.statusCode, 200, exchanged.body);
    assert.deepEqual(exchanged.json(), { accessToken: 'test-access' });
    assert.match(String(exchanged.headers['set-cookie']), /HttpOnly/);
    assert.equal(exchanged.headers['cache-control'], 'no-store');
    assert.equal((await exchange(config.frontendUrl)).statusCode, 400);
  } finally {
    await app.close();
  }
});
