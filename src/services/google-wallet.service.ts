import { createHash, createPrivateKey } from 'node:crypto';
import { JWT } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { signQrPayload } from '../lib/qrcode';
import { getEligibleTicket, serialNumber } from './wallet-ticket';

const base = 'https://walletobjects.googleapis.com/walletobjects/v1/';
const unavailable = () => Object.assign(new Error('Google Wallet is currently unavailable'), { statusCode: 503 });
const localized = (value: string) => ({ defaultValue: { language: 'en', value } });

function settings() {
  const { GOOGLE_WALLET_ENABLED, GOOGLE_WALLET_ISSUER_ID: issuer,
    GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: email, GOOGLE_WALLET_PRIVATE_KEY_BASE64: encoded } = process.env;
  if (GOOGLE_WALLET_ENABLED !== 'true' || !issuer?.match(/^\d+$/) ||
      !email?.match(/^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/) || !encoded) return null;
  try {
    const url = new URL(config.frontendUrl);
    const key = createPrivateKey(Buffer.from(encoded, 'base64'));
    if (url.protocol !== 'https:' || url.username || url.password ||
        key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return null;
    return { issuer, email, key, origin: url.origin };
  } catch {
    return null;
  }
}

export function googleWalletAvailable() {
  return settings() !== null;
}

// Immutable IDs make retries safe. A conflict must never reactivate an inactive pass.
async function ensureResource(client: JWT, resource: 'eventTicketClass' | 'eventTicketObject',
  data: { id: string } & Record<string, unknown>) {
  const url = base + resource;
  const options = { timeout: 8000, retry: false };
  const result = await client.request<Record<string, unknown>>({
    ...options, url, method: 'POST', data, validateStatus: status => status === 409 || (status >= 200 && status < 300),
  });
  const current = result.status === 409
    ? (await client.request<Record<string, unknown>>({ ...options, method: 'GET', url: url + '/' + data.id })).data
    : result.data;
  if (current.id !== data.id) throw unavailable();
  if (resource === 'eventTicketClass') {
    if (current.reviewStatus !== 'APPROVED' || current.multipleDevicesAndHoldersAllowedStatus !== 'ONE_USER_ALL_DEVICES') {
      throw unavailable();
    }
  } else if (current.state !== 'ACTIVE' || current.classId !== data.classId ||
      (current.barcode as { value?: string })?.value !== (data.barcode as { value: string }).value) {
    throw unavailable();
  }
}

export async function createGoogleWalletLink(ticketId: string, ownerId: string) {
  const configured = settings();
  if (!configured) throw unavailable();
  const ticket = await getEligibleTicket(ticketId, ownerId);
  const { issuer, key, email, origin } = configured;
  const { event } = ticket;
  const client = new JWT({ email, key: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
    scopes: ['https://www.googleapis.com/auth/wallet_object.issuer'] });
  const address = event.venueAddress || event.locationCity;
  const details = {
    eventName: localized(event.title),
    ...(event.venueName && { venue: { name: localized(event.venueName), ...(address && { address: localized(address) }) } }),
    dateTime: { start: event.startsAt.toISOString(), ...(event.endsAt && { end: event.endsAt.toISOString() }) },
  };
  const version = createHash('sha256').update(JSON.stringify([ticket.eventId, details])).digest('hex');
  const classId = issuer + '.event_' + version;
  const id = issuer + '.ticket_' + serialNumber(ticket) + '_' + version;
  try {
    await ensureResource(client, 'eventTicketClass', {
      id: classId, issuerName: 'Tick3t', reviewStatus: 'UNDER_REVIEW',
      multipleDevicesAndHoldersAllowedStatus: 'ONE_USER_ALL_DEVICES', ...details,
    });
    await ensureResource(client, 'eventTicketObject', {
      id, classId, state: 'ACTIVE', ticketType: localized(ticket.ticketTier.name),
      ...(ticket.seatInfo && { seatInfo: { seat: localized(ticket.seatInfo) } }),
      barcode: { type: 'QR_CODE', value: signQrPayload(ticket.qrCodeSecret) },
    });
  } catch {
    // Transport errors can contain the bearer token and the admission code.
    throw unavailable();
  }

  const current = await getEligibleTicket(ticketId, ownerId);
  if (current.qrCodeSecret !== ticket.qrCodeSecret || JSON.stringify(current.event) !== JSON.stringify(event)) {
    throw unavailable();
  }
  const token = jwt.sign({
    typ: 'savetowallet', origins: [origin], payload: { eventTicketObjects: [{ id }] },
  }, key, { algorithm: 'RS256', issuer: email, audience: 'google', expiresIn: 120 });
  return { url: 'https://pay.google.com/gp/v/save/' + token };
}
