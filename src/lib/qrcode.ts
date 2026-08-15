import QRCode from 'qrcode';
import { createHmac, randomBytes } from 'crypto';
import { config } from '../config';

// ─── Generate a signed QR secret for a ticket ────────────────────────────────

export function generateQrSecret(ticketId: string): string {
  const nonce = randomBytes(16).toString('hex');
  return `${ticketId}:${nonce}`;
}

// ─── Sign a QR payload for scanning ──────────────────────────────────────────

export function signQrPayload(secret: string): string {
  const sig = createHmac('sha256', config.jwt.accessSecret)
    .update(secret)
    .digest('hex')
    .substring(0, 16);
  return `T3:${secret}:${sig}`;
}

// ─── Verify a scanned QR payload ─────────────────────────────────────────────

export function verifyQrPayload(payload: string): {
  valid: boolean;
  ticketId: string | null;
  secret: string | null;
} {
  try {
    if (!payload.startsWith('T3:')) return { valid: false, ticketId: null, secret: null };
    const parts = payload.split(':');
    if (parts.length < 4) return { valid: false, ticketId: null, secret: null };

    const [, ticketId, nonce, providedSig] = parts;
    const secret = `${ticketId}:${nonce}`;
    const expectedSig = createHmac('sha256', config.jwt.accessSecret)
      .update(secret)
      .digest('hex')
      .substring(0, 16);

    if (providedSig !== expectedSig) return { valid: false, ticketId: null, secret: null };
    return { valid: true, ticketId, secret };
  } catch {
    return { valid: false, ticketId: null, secret: null };
  }
}

// ─── Generate QR code as data URL ────────────────────────────────────────────

export async function generateQrDataUrl(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 400,
    color: { dark: '#1a1a2e', light: '#ffffff' },
  });
}

// ─── Generate QR code as SVG ─────────────────────────────────────────────────

export async function generateQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, { type: 'svg', errorCorrectionLevel: 'H' });
}
