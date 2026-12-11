import { createHash } from 'crypto';
import { z } from 'zod';
import prisma from '../lib/prisma';

export const voucherPreviewInput = z.object({
  code: z.string().trim().min(4).max(128),
  eventId: z.string().min(1).max(128),
  ticketTierId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(10),
}).strict();

export function calculateVoucherDiscount(subtotalMinor: number, fixedMinor: number | null, percentageBps: number | null): number {
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor < 0) throw new Error('Invalid subtotal');
  if (fixedMinor !== null && percentageBps === null && Number.isSafeInteger(fixedMinor) && fixedMinor > 0) return Math.min(subtotalMinor, fixedMinor);
  if (fixedMinor === null && percentageBps !== null && Number.isInteger(percentageBps) && percentageBps > 0 && percentageBps <= 10000) {
    return Number(BigInt(subtotalMinor) * BigInt(percentageBps) / BigInt(10000));
  }
  throw new Error('Invalid discount configuration');
}

const unavailable = () => Object.assign(new Error('Voucher is invalid or unavailable for this purchase'), { statusCode: 400 });

export async function previewVoucher(userId: string, input: unknown) {
  const data = voucherPreviewInput.parse(input);
  const codeHash = createHash('sha256').update(data.code).digest('hex');
  const [voucher, tier] = await Promise.all([
    prisma.promotionalVoucher.findUnique({ where: { codeHash } }),
    prisma.ticketTier.findUnique({ where: { id: data.ticketTierId }, include: { event: true } }),
  ]);
  const now = new Date();
  if (!voucher || !tier || tier.eventId !== data.eventId || tier.event.status !== 'published' || tier.event.startsAt <= now || tier.remainingSupply < data.quantity || (tier.saleStartsAt && tier.saleStartsAt > now) || (tier.saleEndsAt && tier.saleEndsAt <= now) ||
      voucher.disabledAt || voucher.startsAt > now || voucher.expiresAt <= now || voucher.uses >= voucher.maxUses ||
      voucher.currency !== tier.currency || (voucher.eventId && voucher.eventId !== tier.eventId) ||
      (voucher.organizerId && voucher.organizerId !== tier.event.organizerId)) throw unavailable();
  const used = await prisma.voucherRedemption.findUnique({ where: { voucherId_userId: { voucherId: voucher.id, userId } } });
  if (used) throw unavailable();
  const subtotalMinor = Number(tier.price.mul(100).mul(data.quantity).toString());
  const discountMinor = calculateVoucherDiscount(subtotalMinor, voucher.fixedMinor, voucher.percentageBps);
  if (discountMinor <= 0) throw unavailable();
  return { currency: tier.currency, subtotalMinor, discountMinor, totalMinor: subtotalMinor - discountMinor, expiresAt: voucher.expiresAt, previewOnly: true };
}
