import { createHash, timingSafeEqual } from 'crypto';
import { config } from '../config';

// Zimbabwe PayNow gateway integration
// Docs: https://developers.paynow.co.zw/docs/

const PAYNOW_INITIATE_URL = 'https://www.paynow.co.zw/interface/initiatetransaction';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Generate a PayNow MD5 hash.
 * The canonical field ordering used by PayNow is the order the fields are
 * placed in the request/response — we always hash in the same order we build
 * the field list so initiation and webhook verification use consistent logic.
 */
function generateHash(values: string[], integrationKey: string): string {
  const str = values.join('') + integrationKey;
  return createHash('md5').update(str).digest('hex').toUpperCase();
}

function buildFormFields(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

function parseResponse(body: string): Record<string, string> {
  return Object.fromEntries(
    body.split('&').map((p) => {
      const [k, ...vs] = p.split('=');
      return [decodeURIComponent(k), decodeURIComponent(vs.join('='))];
    })
  );
}

export interface PaynowPaymentResult {
  success: boolean;
  redirectUrl?: string;
  pollUrl?: string;
  error?: string;
  reference: string;
}

export interface PaynowStatusResult {
  paid: boolean;
  status: string;
  amount?: string;
  reference?: string;
}

// ─── Initiate a PayNow payment ────────────────────────────────────────────────

export async function initiatePaynowPayment(opts: {
  reference: string;
  email: string;
  amount: number;
  description: string;
  phone?: string;
}): Promise<PaynowPaymentResult> {
  const { reference, email, amount, description, phone } = opts;
  const amountStr = amount.toFixed(2);

  const fields: Record<string, string> = {
    id: config.paynow.integrationId,
    reference,
    amount: amountStr,
    additionalinfo: description,
    returnurl: config.paynow.returnUrl,
    resulturl: config.paynow.resultUrl,
    status: 'Message',
    authemail: email,
  };

  if (phone) {
    fields.phone = phone;
    fields.method = 'ecocash';
  }

  // Hash built in the canonical field order PayNow requires:
  // id + reference + amount + additionalinfo + returnurl + resulturl + status
  const hashValues = [
    fields.id,
    fields.reference,
    fields.amount,
    fields.additionalinfo,
    fields.returnurl,
    fields.resulturl,
    fields.status,
  ];
  fields.hash = generateHash(hashValues, config.paynow.integrationKey);

  try {
    const response = await fetch(PAYNOW_INITIATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: buildFormFields(fields),
    });

    const text = await response.text();
    const parsed = parseResponse(text);

    if (parsed.status?.toLowerCase() === 'ok') {
      return {
        success: true,
        redirectUrl: parsed.browserurl,
        pollUrl: parsed.pollurl,
        reference,
      };
    }

    return { success: false, error: parsed.error || 'PayNow initiation failed', reference };
  } catch (err: any) {
    return { success: false, error: err.message, reference };
  }
}

// ─── Poll payment status ──────────────────────────────────────────────────────

export async function queryPaynowStatus(pollUrl: string): Promise<PaynowStatusResult> {
  try {
    const response = await fetch(pollUrl);
    const text = await response.text();
    const parsed = parseResponse(text);

    const status = parsed.status?.toLowerCase() ?? '';
    const paid = status === 'paid' || status === 'awaiting delivery';

    return {
      paid,
      status,
      amount: parsed.amount,
      reference: parsed.reference,
    };
  } catch {
    return { paid: false, status: 'error' };
  }
}

// ─── Verify PayNow webhook callback ──────────────────────────────────────────
//
// PayNow sends these fields in their result callback, in this documented order:
//   reference, paynowreference, amount, status, pollurl, hash
//
// The hash is computed over the other fields (excluding hash itself) in that
// exact order. We reconstruct the hash using the same canonical sequence rather
// than trusting `Object.values()` order (which varies with request parsing).
//
// Uses timing-safe comparison to prevent hash-oracle timing attacks.

const WEBHOOK_FIELD_ORDER = ['reference', 'paynowreference', 'amount', 'status', 'pollurl'] as const;

export function verifyPaynowWebhook(body: Record<string, string>): boolean {
  const { hash } = body;
  if (!hash) return false;

  // Build the value array in canonical field order
  const values = WEBHOOK_FIELD_ORDER.map((field) => body[field] ?? '');
  const expected = generateHash(values, config.paynow.integrationKey);

  // Timing-safe comparison
  try {
    const hashBuf = Buffer.from(hash.toUpperCase(), 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (hashBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(hashBuf, expectedBuf);
  } catch {
    return false;
  }
}
