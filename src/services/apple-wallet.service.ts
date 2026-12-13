import { execFile } from 'node:child_process';
import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import prisma from '../lib/prisma';
import { signQrPayload } from '../lib/qrcode';

const run = promisify(execFile);
const audience = 'tick3t-apple-wallet';
const assets = join(__dirname, '../../assets/apple-wallet');
const unavailable = () => Object.assign(new Error('Apple Wallet is currently unavailable'), { statusCode: 503 });
const invalidLink = () => Object.assign(new Error('This link expired. Open your ticket in Tick3t and try again.'), { statusCode: 401 });

function signingConfig() {
  const {
    APPLE_WALLET_PASS_TYPE_ID: passTypeIdentifier, APPLE_WALLET_TEAM_ID: teamIdentifier,
    APPLE_WALLET_SIGNER_CERT_BASE64: cert64, APPLE_WALLET_SIGNER_KEY_BASE64: key64,
    APPLE_WALLET_WWDR_CERT_BASE64: chain64,
  } = process.env;
  if (!passTypeIdentifier?.match(/^pass\.[a-zA-Z0-9.-]+$/) || !teamIdentifier?.match(/^[A-Z0-9]{10}$/) ||
      !cert64 || !key64 || !chain64) return null;
  try {
    const origin = new URL(config.apiBaseUrl);
    if (origin.protocol !== 'https:' || origin.username || origin.password) return null;
    const cert = new X509Certificate(Buffer.from(cert64, 'base64'));
    const chain = new X509Certificate(Buffer.from(chain64, 'base64'));
    const key = createPrivateKey(Buffer.from(key64, 'base64'));
    const subject = cert.subject.split('\n');
    if (!subject.includes('UID=' + passTypeIdentifier) || !subject.includes('OU=' + teamIdentifier)) return null;
    const now = Date.now();
    if (Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) <= now || Date.parse(chain.validFrom) > now ||
        Date.parse(chain.validTo) <= now || !cert.checkPrivateKey(key) || !cert.verify(chain.publicKey)) return null;
    return { origin, passTypeIdentifier, teamIdentifier, cert: cert.toString(), chain: chain.toString(),
      key: key.export({ type: 'pkcs8', format: 'pem' }) };
  } catch {
    return null;
  }
}

export function appleWalletAvailable() {
  return signingConfig() !== null;
}

async function getEligibleTicket(ticketId: string, ownerId: string) {
  const ticket = await prisma.ticket.findFirst({
    where: {
      id: ticketId, ownerId, status: 'valid', category: 'concert',
      event: { status: 'published', OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
      NOT: { listing: { is: { status: 'reserved' } } },
    },
    select: {
      id: true, qrCodeSecret: true, seatInfo: true,
      event: { select: { title: true, startsAt: true, endsAt: true, venueName: true, venueAddress: true, locationCity: true } },
      ticketTier: { select: { name: true } },
    },
  });
  if (!ticket) throw Object.assign(new Error('This ticket is unavailable for Apple Wallet'), { statusCode: 404 });
  return ticket;
}

function serialNumber(ticket: Awaited<ReturnType<typeof getEligibleTicket>>) {
  return createHash('sha256').update(ticket.qrCodeSecret).digest('hex');
}

export async function createAppleWalletLink(ticketId: string, ownerId: string) {
  const configured = signingConfig();
  if (!configured) throw unavailable();
  const ticket = await getEligibleTicket(ticketId, ownerId);
  const token = jwt.sign({ ticketId, serial: serialNumber(ticket) }, config.jwt.accessSecret, {
    subject: ownerId, algorithm: 'HS256', audience, expiresIn: 60,
  });
  // The fragment is kept out of request URLs and submitted in the download form.
  const url = new URL('/wallet/apple', configured.origin);
  url.hash = token;
  return { url: url.href };
}

export async function downloadAppleWalletPass(token: string) {
  const configured = signingConfig();
  if (!configured) throw unavailable();
  let claims: jwt.JwtPayload;
  try {
    const payload = jwt.verify(token, config.jwt.accessSecret, { audience, algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub || typeof payload.ticketId !== 'string' ||
        typeof payload.serial !== 'string' || typeof payload.exp !== 'number') throw invalidLink();
    claims = payload;
  } catch {
    throw invalidLink();
  }

  const ticket = await getEligibleTicket(claims.ticketId, claims.sub!);
  const serial = serialNumber(ticket);
  if (serial !== claims.serial) throw invalidLink();
  const { event } = ticket;
  const venue = [event.venueName, event.venueAddress ?? event.locationCity].filter(Boolean).join(', ');
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: configured.passTypeIdentifier,
    teamIdentifier: configured.teamIdentifier,
    serialNumber: serial,
    organizationName: 'Tick3t',
    description: 'Ticket for ' + event.title,
    logoText: 'Tick3t',
    backgroundColor: 'rgb(24, 21, 49)',
    foregroundColor: 'rgb(255, 255, 255)',
    labelColor: 'rgb(203, 191, 242)',
    sharingProhibited: true,
    relevantDate: event.startsAt.toISOString(),
    ...(event.endsAt && { expirationDate: event.endsAt.toISOString() }),
    barcodes: [{ format: 'PKBarcodeFormatQR', message: signQrPayload(ticket.qrCodeSecret), messageEncoding: 'iso-8859-1' }],
    eventTicket: {
      primaryFields: [{ key: 'event', label: 'Event', value: event.title }],
      secondaryFields: [{ key: 'date', label: 'Starts', value: event.startsAt.toISOString(), dateStyle: 'PKDateStyleMedium', timeStyle: 'PKDateStyleShort' }],
      auxiliaryFields: [
        { key: 'tier', label: 'Ticket', value: ticket.ticketTier.name },
        ...(venue ? [{ key: 'venue', label: 'Venue', value: venue }] : []),
        ...(ticket.seatInfo ? [{ key: 'seat', label: 'Seat', value: ticket.seatInfo }] : []),
      ],
    },
  };

  const directory = await mkdtemp(join(tmpdir(), 'tick3t-pass-'));
  try {
    const files = {
      'pass.json': Buffer.from(JSON.stringify(pass)),
      'icon.png': await readFile(join(assets, 'icon.png')),
      'icon@2x.png': await readFile(join(assets, 'icon@2x.png')),
      'icon@3x.png': await readFile(join(assets, 'icon@3x.png')),
    };
    const names = Object.keys(files);
    const manifest = Object.fromEntries(Object.entries(files)
      .map(([name, bytes]) => [name, createHash('sha1').update(bytes).digest('hex')]));
    await Promise.all([
      ...Object.entries(files).map(([name, bytes]) => writeFile(join(directory, name), bytes)),
      writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest)),
      writeFile(join(directory, 'signer.pem'), configured.cert),
      writeFile(join(directory, 'chain.pem'), configured.chain),
      writeFile(join(directory, 'key.pem'), configured.key, { mode: 0o600 }),
    ]);
    await run('openssl', [
      'smime', '-binary', '-sign', '-signer', 'signer.pem', '-inkey', 'key.pem', '-certfile', 'chain.pem',
      '-in', 'manifest.json', '-out', 'signature', '-outform', 'DER', '-md', 'sha256',
    ], { cwd: directory, timeout: 8_000 });
    await run('zip', ['-q', 'ticket.pkpass', ...names, 'manifest.json', 'signature'], { cwd: directory, timeout: 8_000 });
    return await readFile(join(directory, 'ticket.pkpass'));
  } catch {
    throw unavailable();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
