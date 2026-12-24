import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app';
import { config } from '../src/config';
import prisma from '../src/lib/prisma';
import { generateQrSecret, verifyQrPayload } from '../src/lib/qrcode';
import { signAccessToken } from '../src/services/auth.service';
import { transferTicket } from '../src/services/ticket.service';

const run = promisify(execFile);

test('Apple Wallet signs the current admission credential and rejects stale download links', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tick3t-wallet-test-'));
  const suffix = randomUUID();
  const { apiBaseUrl } = config;
  const savedEnv = { ...process.env };
  const app = await buildApp();
  const users = [];
  let eventId: string | undefined;
  try {
    await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=Wallet Fixture Authority', '-days', '1',
      '-keyout', 'chain.key', '-out', 'chain.pem'], { cwd: dir });
    await run('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=Tick3t Pass/UID=pass.test.tick3t/OU=T3T1234567',
      '-keyout', 'pass.key', '-out', 'pass.csr'], { cwd: dir });
    await run('openssl', ['x509', '-req', '-in', 'pass.csr', '-CA', 'chain.pem', '-CAkey', 'chain.key', '-CAcreateserial',
      '-out', 'pass.pem', '-days', '1'], { cwd: dir });
    Object.assign(config, { apiBaseUrl: 'https://api.example.test' });
    Object.assign(process.env, {
      APPLE_WALLET_PASS_TYPE_ID: 'pass.test.tick3t', APPLE_WALLET_TEAM_ID: 'T3T1234567',
      APPLE_WALLET_SIGNER_CERT_BASE64: (await readFile(join(dir, 'pass.pem'))).toString('base64'),
      APPLE_WALLET_SIGNER_KEY_BASE64: (await readFile(join(dir, 'pass.key'))).toString('base64'),
      APPLE_WALLET_WWDR_CERT_BASE64: (await readFile(join(dir, 'chain.pem'))).toString('base64'),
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
      title: 'Apple Wallet fixture event', organizerId: organizer.id, status: 'published', venueName: 'Test venue',
      startsAt: new Date(Date.now() + 3_600_000), endsAt: new Date(Date.now() + 7_200_000), totalCapacity: 1, eventCode: suffix.slice(0, 6),
    } });
    eventId = event.id;
    const tier = await prisma.ticketTier.create({ data: { eventId, name: 'General', price: 10, totalSupply: 1, remainingSupply: 0 } });
    const ticket = await prisma.ticket.create({ data: {
      eventId, ticketTierId: tier.id, ownerId: owner.id, purchaserId: owner.id, qrCodeSecret: generateQrSecret(suffix),
      originalPrice: 10, purchasePrice: 10,
    } });
    const headers = (user: typeof owner) => ({ authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) });
    const start = (user: typeof owner, ticketId = ticket.id) => app.inject({ method: 'POST', url: '/tickets/' + ticketId + '/wallet/apple', headers: headers(user) });
    const download = (token: string) => app.inject({
      method: 'POST', url: '/wallet/apple/pass', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ token }).toString(),
    });
    assert.equal((await start(recipient)).statusCode, 404);
    const result = await start(owner);
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers['cache-control'], 'private, no-store');
    const link = new URL(result.json().url);
    assert.equal(link.origin, 'https://api.example.test');
    assert.equal(link.pathname, '/wallet/apple');
    assert.equal(link.search, '');
    const page = await app.inject({ url: link.pathname });
    assert.equal(page.statusCode, 200);
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    assert.match(String(page.headers['content-security-policy']), /form-action 'self'/);

    const token = link.hash.slice(1);
    const claims = jwt.decode(token) as jwt.JwtPayload;
    const expired = jwt.sign({ sub: owner.id, ticketId: claims.ticketId, serial: claims.serial },
      config.jwt.accessSecret, { audience: 'tick3t-apple-wallet', expiresIn: -1 });
    assert.equal((await download(expired)).statusCode, 401);
    assert.equal((await download(headers(owner).authorization.slice(7))).statusCode, 401);
    const response = await download(token);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'application/vnd.apple.pkpass');
    await writeFile(join(dir, 'pass.pkpass'), response.rawPayload);
    await run('unzip', ['-q', 'pass.pkpass', '-d', 'contents'], { cwd: dir });
    await run('openssl', ['smime', '-verify', '-inform', 'DER', '-in', 'signature', '-content', 'manifest.json',
      '-CAfile', '../chain.pem', '-purpose', 'any', '-out', 'verified.json'], { cwd: join(dir, 'contents') });

    const pass = JSON.parse(await readFile(join(dir, 'contents', 'pass.json'), 'utf8'));
    const manifest = JSON.parse(await readFile(join(dir, 'contents', 'manifest.json'), 'utf8'));
    assert.deepEqual(Object.keys(manifest).sort(), ['icon.png', 'icon@2x.png', 'icon@3x.png', 'pass.json']);
    for (const [name, hash] of Object.entries(manifest)) {
      assert.equal(createHash('sha1').update(await readFile(join(dir, 'contents', name))).digest('hex'), hash);
    }
    assert.equal(pass.eventTicket.primaryFields[0].value, event.title);
    assert.equal(pass.sharingProhibited, true);
    assert.equal(verifyQrPayload(pass.barcodes[0].message).secret, ticket.qrCodeSecret);

    await transferTicket(ticket.id, owner.id, recipient.email);
    assert.equal((await download(token)).statusCode, 404);
    const received = await prisma.ticket.findFirstOrThrow({ where: { eventId, ownerId: recipient.id } });
    const recipientPass = await start(recipient, received.id);
    assert.equal(recipientPass.statusCode, 200);
    const newClaims = jwt.decode(new URL(recipientPass.json().url).hash.slice(1)) as jwt.JwtPayload;
    assert.notEqual(newClaims.serial, claims.serial);
    await prisma.ticket.update({ where: { id: received.id }, data: { status: 'used' } });
    assert.equal((await start(recipient, received.id)).statusCode, 404);

    delete process.env.APPLE_WALLET_SIGNER_KEY_BASE64;
    assert.equal((await start(recipient)).statusCode, 503);
  } finally {
    await app.close();
    Object.assign(config, { apiBaseUrl });
    for (const key of new Set([...Object.keys(process.env), ...Object.keys(savedEnv)])) {
      if (!key.startsWith('APPLE_WALLET_')) continue;
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    if (eventId) {
      await prisma.ticketTransfer.deleteMany({ where: { ticket: { eventId } } });
      await prisma.ticket.deleteMany({ where: { eventId } });
      await prisma.event.delete({ where: { id: eventId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await rm(dir, { recursive: true, force: true });
  }
});
