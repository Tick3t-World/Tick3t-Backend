import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { JWT } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app';
import { config } from '../src/config';
import prisma from '../src/lib/prisma';
import { generateQrSecret, verifyQrPayload } from '../src/lib/qrcode';
import { signAccessToken } from '../src/services/auth.service';
import { transferTicket } from '../src/services/ticket.service';

test('Google Wallet signs only approved, current, owner-authorized admission objects', async t => {
  const suffix = randomUUID();
  const { frontendUrl } = config;
  const savedEnv = { ...process.env };
  const app = await buildApp();
  const users = [];
  let eventId: string | undefined;
  try {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    Object.assign(config, { frontendUrl: 'https://tick3t.example.test' });
    Object.assign(process.env, {
      GOOGLE_WALLET_ENABLED: 'false', GOOGLE_WALLET_ISSUER_ID: '12345',
      GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: 'wallet@fixture.iam.gserviceaccount.com',
      GOOGLE_WALLET_PRIVATE_KEY_BASE64: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
    });
    const organizer = await prisma.user.create({ data: {
      email: 'org-' + suffix + '@example.test', organizerProfile: { create: { businessName: 'Wallet fixture' } },
    } });
    users.push(organizer.id);
    const owner = await prisma.user.create({ data: { email: 'owner-' + suffix + '@example.test', emailVerifiedAt: new Date() } });
    users.push(owner.id);
    const recipient = await prisma.user.create({ data: { email: 'recipient-' + suffix + '@example.test', emailVerifiedAt: new Date() } });
    users.push(recipient.id);
    const event = await prisma.event.create({ data: {
      title: 'Google Wallet fixture event', organizerId: organizer.id, status: 'published', venueName: 'Test venue',
      startsAt: new Date(Date.now() + 3_600_000), endsAt: new Date(Date.now() + 7_200_000), totalCapacity: 1, eventCode: suffix.slice(0, 6),
    } });
    eventId = event.id;
    const tier = await prisma.ticketTier.create({ data: { eventId, name: 'General', price: 10, totalSupply: 1, remainingSupply: 0 } });
    const ticket = await prisma.ticket.create({ data: {
      eventId, ticketTierId: tier.id, ownerId: owner.id, purchaserId: owner.id, qrCodeSecret: generateQrSecret(suffix),
      originalPrice: 10, purchasePrice: 10,
    } });
    const headers = (user: typeof owner) => ({ authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) });

    const start = (user: typeof owner) => app.inject({
      method: 'POST', url: '/tickets/' + ticket.id + '/wallet/google', headers: headers(user),
    });
    const qr = () => app.inject({ url: '/tickets/' + ticket.id + '/qr', headers: headers(owner) });
    const records = new Map();
    let approved = false;
    let transfer = false;
    let offline = false;
    t.mock.method(JWT.prototype, 'request', async ({ method, url, data }) => {
      if (offline) throw new Error('sensitive-provider-error');
      if (transfer && method === 'GET' && url.includes('eventTicketObject')) {
        await transferTicket(ticket.id, owner.id, recipient.email);
      }
      if (method === 'GET') return { status: 200, data: records.get(url) };
      const key = url + '/' + data.id;
      if (records.has(key)) return { status: 409 };
      if (data.reviewStatus) {
        if (!approved) return { status: 200, data };
        data.reviewStatus = 'APPROVED';
      }
      records.set(key, data);
      return { status: 200, data };
    });
    assert.equal((await qr()).json().googleWalletAvailable, false);
    assert.equal((await start(owner)).statusCode, 503);
    process.env.GOOGLE_WALLET_ENABLED = 'true';
    assert.equal((await qr()).json().googleWalletAvailable, true);
    assert.equal((await start(recipient)).statusCode, 404);
    assert.equal(records.size, 0);
    assert.equal((await start(owner)).statusCode, 503);
    approved = true;
    const result = await start(owner);
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers['cache-control'], 'private, no-store');
    const link = new URL(result.json().url);
    assert.equal(link.origin, 'https://pay.google.com');
    assert.ok(link.pathname.startsWith('/gp/v/save/'));
    const claims = jwt.verify(link.pathname.split('/').pop()!, publicKey, {
      algorithms: ['RS256'], issuer: process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL, audience: 'google',
    }) as jwt.JwtPayload;
    assert.equal(claims.typ, 'savetowallet');
    assert.equal(claims.exp! - claims.iat!, 120);
    assert.deepEqual(claims.origins, [config.frontendUrl]);
    const [passClass, pass] = Array.from(records.values());
    assert.equal(passClass.multipleDevicesAndHoldersAllowedStatus, 'ONE_USER_ALL_DEVICES');
    assert.equal(pass.classId, passClass.id);
    assert.equal(verifyQrPayload(pass.barcode.value).secret, ticket.qrCodeSecret);
    assert.deepEqual(claims.payload, { eventTicketObjects: [{ id: pass.id }] });
    assert.equal(JSON.stringify(claims).includes(ticket.qrCodeSecret), false);
    assert.equal((await start(owner)).statusCode, 200);
    assert.equal(records.size, 2);
    pass.state = 'INACTIVE';
    assert.equal((await start(owner)).statusCode, 503);
    pass.state = 'ACTIVE';
    offline = true;
    const failure = await start(owner);
    assert.equal(failure.statusCode, 503);
    assert.doesNotMatch(failure.body, /sensitive-provider-error/);
    offline = false;
    transfer = true;
    assert.equal((await start(owner)).statusCode, 404);
  } finally {
    await app.close();
    Object.assign(config, { frontendUrl });
    for (const key of new Set([...Object.keys(process.env), ...Object.keys(savedEnv)])) {
      if (!key.startsWith('GOOGLE_WALLET_')) continue;
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    if (eventId) {
      await prisma.ticketTransfer.deleteMany({ where: { ticket: { eventId } } });
      await prisma.ticket.deleteMany({ where: { eventId } });
      await prisma.event.delete({ where: { id: eventId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
});
