import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { debitGiftInTransaction, previewGiftSpend } from './gift-card.service';
import { calculateVoucherDiscount, consumeVoucherInTransaction, previewVoucher } from './voucher.service';
import { enforceTicketAccountLimit, issueTicketsInTransaction } from './ticket.service';
import { calculateFeeBreakdown } from './payout.service';

const selectionSchema = z.object({
  eventId: z.string().min(1).max(128),
  ticketTierId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(10),
  giftId: z.string().min(1).max(128).optional(),
  voucherCode: z.string().trim().min(4).max(128).optional(),
}).strict();

export const coveredCheckoutKey = z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/);
const expectedQuote = z.object({
  subtotalMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  discountMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  giftAppliedMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export const partialTicketAdjustments = selectionSchema.pick({ giftId: true, voucherCode: true })
  .extend({ expected: expectedQuote }).refine(value => !!value.giftId || !!value.voucherCode);
export type PartialTicketAdjustments = z.infer<typeof partialTicketAdjustments>;

const checkoutSchema = selectionSchema.extend({ requestKey: coveredCheckoutKey, expected: expectedQuote.optional() })
  .refine(v => !!v.giftId || !!v.voucherCode);
const previewSchema = selectionSchema.refine(v => !!v.giftId || !!v.voucherCode);
const unavailable = () => Object.assign(new Error('Checkout unavailable or not fully covered'), { statusCode: 409 });
const sandboxType = 'sandbox_covered_checkout';

function checkoutId(userId: string, key: string) {
  return 'giftcheckout_' + createHash('sha256').update(JSON.stringify([userId, key])).digest('hex');
}

export async function getSandboxCoveredCheckout(userId: string, requestKey: string) {
  const payment = await prisma.payment.findFirst({
    where: {
      id: checkoutId(userId, requestKey), userId, status: 'completed',
      metadataJson: { path: ['type'], equals: sandboxType },
    },
    select: { id: true, ticketIdsJson: true },
  });
  return payment ? { paymentId: payment.id, tickets: payment.ticketIdsJson } : null;
}

export async function completeCoveredCheckout(userId: string, raw: unknown, options: { sandbox?: boolean } = {}) {
  const input = checkoutSchema.parse(raw);
  const type = options.sandbox ? sandboxType : 'covered_checkout';
  const expected = input.expected;
  if (options.sandbox && !expected) throw Object.assign(new Error('Confirm the checkout quote before redeeming'), { statusCode: 400 });
  const id = checkoutId(userId, input.requestKey);
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  function replay(payment: { userId: string; status: string; metadataJson: Prisma.JsonValue; ticketIdsJson: Prisma.JsonValue }) {
    const meta = payment.metadataJson as { fingerprint?: string; type?: string } | null;
    if (payment.userId !== userId || payment.status !== 'completed' || meta?.fingerprint !== fingerprint || meta.type !== type) {
      throw unavailable();
    }
    return { paymentId: id, tickets: payment.ticketIdsJson };
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${input.eventId} FOR UPDATE`;
        const existing = await tx.payment.findUnique({ where: { id } });
        if (existing) return replay(existing);

        await tx.$queryRaw`SELECT id FROM ticket_tiers WHERE id = ${input.ticketTierId} AND "eventId" = ${input.eventId} FOR UPDATE`;
        const now = new Date();
        const tier = await tx.ticketTier.findUnique({ where: { id: input.ticketTierId }, include: { event: true } });
        if (!tier || tier.currency !== 'USD' || tier.eventId !== input.eventId || tier.event.status !== 'published' ||
            tier.event.startsAt <= now || tier.remainingSupply < input.quantity ||
            (tier.saleStartsAt && tier.saleStartsAt > now) || (tier.saleEndsAt && tier.saleEndsAt <= now)) throw unavailable();

        if (options.sandbox) {
          const buyer = await tx.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
          if (!buyer?.emailVerifiedAt) {
            throw Object.assign(new Error('Verify your email before redeeming at checkout'), { statusCode: 403 });
          }
          const pending = await tx.smileTicketCheckout.findFirst({
            where: { eventId: input.eventId, payment: { userId, status: 'pending' } }, select: { paymentId: true },
          });
          if (pending) {
            throw Object.assign(new Error('Resolve your pending ticket payment before redeeming'), { statusCode: 409 });
          }
        }

        await enforceTicketAccountLimit(tx, tier.event, userId, input.quantity);
        const subtotalMinor = Number(tier.price.mul(100).mul(input.quantity).toString());
        if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0) throw unavailable();
        const voucher = input.voucherCode ? await tx.promotionalVoucher.findUnique({
          where: { codeHash: createHash('sha256').update(input.voucherCode).digest('hex') },
        }) : null;
        if (input.voucherCode && !voucher) throw unavailable();
        const discountMinor = voucher ? calculateVoucherDiscount(subtotalMinor, voucher.fixedMinor, voucher.percentageBps) : 0;
        const due = subtotalMinor - discountMinor;
        if (due > 0 && !input.giftId) throw unavailable();
        if (expected && (expected.subtotalMinor !== subtotalMinor || expected.discountMinor !== discountMinor || expected.giftAppliedMinor !== due)) {
          throw Object.assign(new Error('The checkout total changed. Review the updated quote before redeeming.'), { statusCode: 409 });
        }

        await tx.payment.create({ data: {
          id, userId, eventId: input.eventId, currency: tier.currency, amount: 0, paymentMethod: 'free', status: 'processing',
          metadataJson: { type, fingerprint, subtotalMinor, discountMinor, giftAppliedMinor: due },
        } });
        const common = { userId, paymentId: id, eventId: input.eventId, organizerId: tier.event.organizerId, currency: tier.currency };
        if (voucher) await consumeVoucherInTransaction(tx, { ...common, voucherId: voucher.id, subtotalMinor, expectedDiscountMinor: discountMinor });
        if (input.giftId && due > 0) await debitGiftInTransaction(tx, { ...common, giftId: input.giftId, amountMinor: due });
        const tickets = await issueTicketsInTransaction(tx, {
          eventId: input.eventId, ticketTierId: tier.id, purchaserId: userId, quantity: input.quantity,
          purchasePrice: new Prisma.Decimal(due).div(100).div(input.quantity),
        }, tier.price);
        const ids = tickets.map(ticket => ticket.id);
        const settlement = options.sandbox ? {} : { ...calculateFeeBreakdown(due / 100), recipientId: tier.event.organizerId };
        await tx.payment.update({
          where: { id }, data: { status: 'completed', ticketIdsJson: ids, ...settlement },
        });
        return { paymentId: id, tickets: ids };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2034', 'P2002'].includes(error.code)) throw error;
      const existing = await prisma.payment.findUnique({ where: { id } });
      if (existing) return replay(existing);
      if (error.code !== 'P2034' || attempt === 2) throw unavailable();
    }
  }
  throw unavailable();
}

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

export async function pricePartialTicketOrder(
  tx: Prisma.TransactionClient, userId: string, subtotalMinor: number, adjustments: PartialTicketAdjustments,
) {
  const { giftId, voucherCode, expected } = adjustments;
  if (subtotalMinor !== expected.subtotalMinor) throw changedQuote();
  const voucher = voucherCode ? await tx.promotionalVoucher.findUnique({
    where: { codeHash: createHash('sha256').update(voucherCode).digest('hex') },
  }) : null;
  if (voucherCode && !voucher) throw unavailable();
  const discountMinor = voucher ? calculateVoucherDiscount(subtotalMinor, voucher.fixedMinor, voucher.percentageBps) : 0;
  const card = giftId ? await tx.giftCard.findFirst({
    where: { id: giftId, ownerId: userId }, select: { balanceMinor: true },
  }) : null;
  const giftAppliedMinor = Math.min(card?.balanceMinor ?? 0, subtotalMinor - discountMinor);
  const remainingDueMinor = subtotalMinor - discountMinor - giftAppliedMinor;
  if (expected.discountMinor !== discountMinor || expected.giftAppliedMinor !== giftAppliedMinor ||
      (giftId && giftAppliedMinor <= 0) || (voucherCode && discountMinor <= 0) ||
      remainingDueMinor <= 0 || remainingDueMinor === subtotalMinor) throw changedQuote();
  return { subtotalMinor, discountMinor, giftAppliedMinor, remainingDueMinor, voucherId: voucher?.id, giftId };
}

function changedQuote() {
  return Object.assign(new Error('The checkout total changed. Review the updated quote before paying.'), { statusCode: 409 });
}

export async function reservePartialTicketSavings(
  tx: Prisma.TransactionClient,
  payment: { id: string; userId: string; currency: string },
  event: { id: string; organizerId: string },
  quote: Awaited<ReturnType<typeof pricePartialTicketOrder>>,
) {
  const common = { userId: payment.userId, paymentId: payment.id, eventId: event.id, organizerId: event.organizerId, currency: payment.currency };
  if (quote.voucherId) await consumeVoucherInTransaction(tx, {
    ...common, voucherId: quote.voucherId, subtotalMinor: quote.subtotalMinor, expectedDiscountMinor: quote.discountMinor,
  });
  if (quote.giftId) await debitGiftInTransaction(tx, {
    ...common, giftId: quote.giftId, amountMinor: quote.giftAppliedMinor,
  });
}

// The parent transaction locks the order's event and handles only a pending payment.
export async function releasePartialTicketSavings(tx: Prisma.TransactionClient, paymentId: string) {
  const voucher = await tx.voucherRedemption.findUnique({ where: { paymentId } });
  if (voucher) {
    await tx.promotionalVoucher.update({ where: { id: voucher.voucherId }, data: { uses: { decrement: 1 } } });
    await tx.voucherRedemption.delete({ where: { paymentId } });
  }
  const debit = await tx.giftCardEntry.findUnique({ where: { operationKey: 'spend:' + paymentId } });
  if (debit) {
    const restoredMinor = -debit.deltaMinor;
    await tx.giftCard.update({
      where: { id: debit.giftCardId },
      data: {
        balanceMinor: { increment: restoredMinor },
        entries: { create: { operationKey: 'release:' + paymentId, deltaMinor: restoredMinor, kind: 'release' } },
      },
    });
  }
}
