import { z } from 'zod';

export const payoutRequestSchema = z.object({
  requestKey: z.string().regex(/^[a-f0-9]{64}$/, 'Refresh the payout balance before submitting'),
  amount: z.number().positive().max(99999999.99).multipleOf(0.01),
  method: z.enum(['ton_wallet', 'bank_transfer']),
  notes: z.string().trim().max(500).optional(),
}).refine(input => input.method !== 'bank_transfer' || (input.notes?.length ?? 0) >= 5,
  { message: 'Enter bank account details', path: ['notes'] });
