import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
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


export const createVoucherInput = z.object({
  eventId: z.string().min(1).max(128),
  currency: z.string().regex(/^[A-Z]{3}$/),
  fixedMinor: z.number().int().min(1).max(100000000).optional(),
  percentageBps: z.number().int().min(1).max(10000).optional(),
  startsAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  maxUses: z.number().int().min(1).max(10000),
}).strict().refine(v => (v.fixedMinor === undefined) !== (v.percentageBps === undefined), { message: 'Choose one discount type' });

export async function createOrganizerVoucher(organizerId: string, input: unknown) {
  const data = createVoucherInput.parse(input);
  const startsAt = new Date(data.startsAt), expiresAt = new Date(data.expiresAt);
  if (expiresAt <= startsAt || expiresAt <= new Date()) throw Object.assign(new Error('Invalid validity period'), { statusCode: 400 });
  const event = await prisma.event.findFirst({ where: { id: data.eventId, organizerId, status: 'published', startsAt: { gt: new Date() }, ticketTiers: { some: { currency: data.currency } } }, select: { id: true, startsAt: true } });
  if (!event || expiresAt > event.startsAt) throw Object.assign(new Error('Event or validity period unavailable'), { statusCode: 400 });
  const code = randomBytes(16).toString('hex');
  const voucher = await prisma.promotionalVoucher.create({ data: {
    codeHash: createHash('sha256').update(code).digest('hex'), organizerId, eventId: event.id, currency: data.currency,
    fixedMinor: data.fixedMinor, percentageBps: data.percentageBps, startsAt, expiresAt, maxUses: data.maxUses,
  }, select: { id: true } });
  return { id: voucher.id, code };
}

export async function listOrganizerVouchers(organizerId: string) {
  return prisma.promotionalVoucher.findMany({ where: { organizerId }, orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, eventId: true, currency: true, fixedMinor: true, percentageBps: true, startsAt: true, expiresAt: true, maxUses: true, uses: true, disabledAt: true, createdAt: true } });
}

export async function disableOrganizerVoucher(organizerId: string, id: string) {
  const result = await prisma.promotionalVoucher.updateMany({ where: { id, organizerId, disabledAt: null }, data: { disabledAt: new Date() } });
  if (!result.count) throw Object.assign(new Error('Voucher not found or already disabled'), { statusCode: 404 });
  return { id, status: 'disabled' };
}


// Internal only: invoke inside the same transaction as ticket issuance.
export async function consumeVoucherInTransaction(tx: Prisma.TransactionClient, input: {
  voucherId: string; userId: string; paymentId: string; eventId: string; organizerId: string;
  currency: string; subtotalMinor: number; expectedDiscountMinor: number;
}) {
  const payment = await tx.payment.findFirst({ where: { id: input.paymentId, userId: input.userId, eventId: input.eventId, currency: input.currency, status: 'processing' } });
  if (!payment) throw unavailable();
  const prior = await tx.voucherRedemption.findUnique({ where: { paymentId: input.paymentId } });
  if (prior) {
    if (prior.voucherId !== input.voucherId || prior.userId !== input.userId || prior.discountMinor !== input.expectedDiscountMinor) throw unavailable();
    return prior;
  }
  const voucher = await tx.promotionalVoucher.findUnique({ where: { id: input.voucherId } });
  const now = new Date();
  if (!voucher || voucher.disabledAt || voucher.startsAt > now || voucher.expiresAt <= now ||
      voucher.currency !== input.currency || (voucher.eventId && voucher.eventId !== input.eventId) ||
      (voucher.organizerId && voucher.organizerId !== input.organizerId)) throw unavailable();
  const discount = calculateVoucherDiscount(input.subtotalMinor, voucher.fixedMinor, voucher.percentageBps);
  if (discount <= 0 || discount !== input.expectedDiscountMinor) throw unavailable();
  const updated = await tx.promotionalVoucher.updateMany({
    where: { id: voucher.id, disabledAt: null, startsAt: { lte: now }, expiresAt: { gt: now },
      maxUses: voucher.maxUses, uses: { lt: voucher.maxUses }, currency: voucher.currency,
      fixedMinor: voucher.fixedMinor, percentageBps: voucher.percentageBps,
      organizerId: voucher.organizerId, eventId: voucher.eventId },
    data: { uses: { increment: 1 } },
  });
  if (updated.count !== 1) throw unavailable();
  // Unique constraints reject duplicate account or payment use; the caller must roll back on error.
  return tx.voucherRedemption.create({ data: { voucherId: voucher.id, userId: input.userId, paymentId: input.paymentId, discountMinor: discount } });
}
