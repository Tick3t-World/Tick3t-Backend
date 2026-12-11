import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { debitGiftInTransaction } from './gift-card.service';
import { calculateVoucherDiscount, consumeVoucherInTransaction } from './voucher.service';
import { issueTicketsInTransaction } from './ticket.service';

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
  return prisma.$transaction(async tx => {
    const existing = await tx.payment.findUnique({ where: { id } });
    if (existing) {
      const meta = existing.metadataJson as { fingerprint?: string } | null;
      if (existing.userId !== userId || existing.status !== 'completed' || meta?.fingerprint !== fingerprint) throw unavailable();
      return { paymentId: id, tickets: existing.ticketIdsJson };
    }
    const now = new Date();
    const tier = await tx.ticketTier.findUnique({ where: { id: input.ticketTierId }, include: { event: true } });
    if (!tier || tier.eventId !== input.eventId || tier.event.status !== 'published' || tier.event.startsAt <= now ||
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
    await tx.payment.update({ where: { id }, data: { status: 'completed', ticketIdsJson: ids } });
    return { paymentId: id, tickets: ids };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
