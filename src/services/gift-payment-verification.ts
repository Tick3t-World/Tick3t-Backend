import { z } from 'zod';

// Internal adapter contract. Evidence must come from an authenticated provider
// callback or server-to-server verification, never a customer request.
const confirmation = z.object({
  reference: z.string().min(1).max(256),
  currency: z.literal('USD'),
  amountMinor: z.number().int().positive().max(100000),
  status: z.literal('paid'),
}).strict();

export function validateGiftPaymentConfirmation(expected: {
  reference: string; currency: string; amountMinor: number;
}, evidence: unknown) {
  const actual = confirmation.parse(evidence);
  if (!expected.reference || actual.reference !== expected.reference ||
      actual.currency !== expected.currency || actual.amountMinor !== expected.amountMinor) {
    throw new Error('Gift payment confirmation mismatch');
  }
  return actual;
}
