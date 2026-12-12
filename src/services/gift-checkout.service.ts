import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { debitGiftInTransaction, previewGiftSpend } from './gift-card.service';
import { calculateVoucherDiscount, consumeVoucherInTransaction, previewVoucher } from './voucher.service';
import { issueTicketsInTransaction } from './ticket.service';
import { calculateFeeBreakdown } from './payout.service';

const inputSchema = z.object({
  eventId: z.string().min(1).max(128),
  ticketTierId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(10),
  giftId: z.string().min(1).max(128).optional(),
  voucherCode: z.string().trim().min(4).max(128).optional(),
  requestKey: z.string().uuid(),
}).strict().refine(v => !!v.giftId || !!v.voucherCode);

const unavailable = () => Object.assign(new Error('Checkout unavailable or not fully covered'), { statusCode: 409 });

// Internal only. Do not expose until settlement accounting and regression tests pass.
export async function completeCoveredCheckout(userId: string, raw: unknown) {
  const input = inputSchema.parse(raw);
  const id = 'giftcheckout_' + createHash('sha256').update(JSON.stringify([userId, input.requestKey])).digest('hex');
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
    const existing = await tx.payment.findUnique({ where: { id } });
    if (existing) {
      const meta = existing.metadataJson as { fingerprint?: string } | null;
      if (existing.userId !== userId || existing.status !== 'completed' || meta?.fingerprint !== fingerprint) throw unavailable();
      return { paymentId: id, tickets: existing.ticketIdsJson };
    }
    const now = new Date();
    const tier = await tx.ticketTier.findUnique({ where: { id: input.ticketTierId }, include: { event: true } });
    if (!tier || tier.currency !== 'USD' || tier.eventId !== input.eventId || tier.event.status !== 'published' || tier.event.startsAt <= now ||
        tier.remainingSupply < input.quantity || (tier.saleStartsAt && tier.saleStartsAt > now) || (tier.saleEndsAt && tier.saleEndsAt <= now)) throw unavailable();
    const subtotalMinor = Number(tier.price.mul(100).mul(input.quantity).toString());
    if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0) throw unavailable();
    const voucher = input.voucherCode ? await tx.promotionalVoucher.findUnique({ where: { codeHash: createHash('sha256').update(input.voucherCode).digest('hex') } }) : null;
    if (input.voucherCode && !voucher) throw unavailable();
    const discountMinor = voucher ? calculateVoucherDiscount(subtotalMinor, voucher.fixedMinor, voucher.percentageBps) : 0;
    const due = subtotalMinor - discountMinor;
    if ((due > 0 && !input.giftId) || (due === 0 && input.giftId)) throw unavailable();
    await tx.payment.create({ data: { id, userId, eventId: input.eventId, currency: tier.currency, amount: 0, paymentMethod: 'free', status: 'processing',
      metadataJson: { type: 'covered_checkout', fingerprint, subtotalMinor, discountMinor, giftAppliedMinor: due } } });
    const common = { userId, paymentId: id, eventId: input.eventId, organizerId: tier.event.organizerId, currency: tier.currency };
    if (voucher) await consumeVoucherInTransaction(tx, { ...common, voucherId: voucher.id, subtotalMinor, expectedDiscountMinor: discountMinor });
    if (input.giftId) await debitGiftInTransaction(tx, { ...common, giftId: input.giftId, amountMinor: due });
    const tickets = await issueTicketsInTransaction(tx, { eventId: input.eventId, ticketTierId: tier.id, purchaserId: userId, quantity: input.quantity, purchasePrice: due / 100 / input.quantity }, tier.price);
    const ids = tickets.map(t => t.id);
    // Gift-funded ticket revenue is recognized when stored value is spent,
    // not when the gift card is originally purchased. External cash remains zero.
    const { platformFeeAmount, recipientAmount } = calculateFeeBreakdown(due / 100);
    await tx.payment.update({ where: { id }, data: {
      status: 'completed', ticketIdsJson: ids,
      platformFeeAmount, recipientAmount, recipientId: tier.event.organizerId,
    } });
    return { paymentId: id, tickets: ids };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2034', 'P2002'].includes(error.code)) throw error;
      const existing = await prisma.payment.findUnique({ where: { id } });
      if (existing) {
        const meta = existing.metadataJson as { fingerprint?: string } | null;
        if (existing.userId === userId && existing.status === 'completed' && meta?.fingerprint === fingerprint) return { paymentId: id, tickets: existing.ticketIdsJson };
        throw unavailable();
      }
      if (error.code !== 'P2034' || attempt === 2) throw unavailable();
    }
  }
  throw unavailable();
}


const previewSchema = z.object({
  eventId: z.string().min(1).max(128),
  ticketTierId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(10),
  giftId: z.string().min(1).max(128).optional(),
  voucherCode: z.string().trim().min(4).max(128).optional(),
}).strict().refine(v => !!v.giftId || !!v.voucherCode);

export async function previewCombinedCheckout(userId: string, raw: unknown) {
  const { giftId, voucherCode, ...selection } = previewSchema.parse(raw);
  const [gift, voucher] = await Promise.all([
    giftId ? previewGiftSpend(userId, { ...selection, giftId }) : null,
    voucherCode ? previewVoucher(userId, { ...selection, code: voucherCode }) : null,
  ]);
  if (!gift && !voucher) throw unavailable();
  if (gift && voucher && (gift.currency !== voucher.currency || gift.subtotalMinor !== voucher.subtotalMinor)) throw unavailable();
  const subtotalMinor = (gift ?? voucher)!.subtotalMinor;
  const currency = (gift ?? voucher)!.currency;
  const discountMinor = voucher?.discountMinor ?? 0;
  const giftAppliedMinor = Math.min(gift?.appliedMinor ?? 0, subtotalMinor - discountMinor);
  return { currency, subtotalMinor, discountMinor, giftAppliedMinor,
    remainingDueMinor: subtotalMinor - discountMinor - giftAppliedMinor,
    projectedBalanceMinor: gift ? gift.projectedBalanceMinor + gift.appliedMinor - giftAppliedMinor : null,
    previewOnly: true, checkoutAvailable: false };
}
