import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { pricePartialTicketOrder, releasePartialTicketSavings, reservePartialTicketSavings, type PartialTicketAdjustments } from './gift-checkout.service';
import { SmilePayGateway } from '../lib/smilepay';
import { enforceTicketAccountLimit, issueReservedTickets, reserveTicketStock } from './ticket.service';

const holdInclude = { payment: true, ticketTier: true } satisfies Prisma.SmileTicketCheckoutInclude;
type Hold = Prisma.SmileTicketCheckoutGetPayload<{ include: typeof holdInclude }>;
type CheckoutInput = { eventId: string; ticketTierId: string; quantity: number; checkoutKey: string; adjustments?: PartialTicketAdjustments };

function ticketPaymentMetadata(payment: Hold['payment']) {
  return payment.metadataJson as {
    type?: string; adjustmentFingerprint?: string;
    subtotalMinor?: number; discountMinor?: number; giftAppliedMinor?: number;
  } | null;
}

export function smileSandboxReturnUrls(frontend: string, api: string) {
  try {
    const frontendUrl = new URL(frontend);
    const apiUrl = new URL(api);
    if ([frontendUrl, apiUrl].some(url => url.protocol !== 'https:' || url.username || url.password)) return null;
    return { frontendUrl, resultUrl: new URL('/payments/smilepay/callback', apiUrl).href };
  } catch {
    return null;
  }
}

function formatCheckout(hold: Hold) {
  const { payment } = hold;
  const metadata = ticketPaymentMetadata(payment);
  return {
    paymentId: payment.id,
    ticketTierId: hold.ticketTierId,
    quantity: hold.quantity,
    status: payment.status,
    tickets: payment.ticketIdsJson,
    redirectUrl: payment.status === 'pending' ? hold.redirectUrl : null,
    amount: payment.amount.toFixed(2),
    currency: payment.currency,
    giftAppliedMinor: metadata?.giftAppliedMinor ?? 0,
    discountMinor: metadata?.discountMinor ?? 0,
  };
}

function checkoutReference(userId: string, eventId: string, key: string) {
  return 'T3S-' + createHash('sha256').update(JSON.stringify([userId, eventId, key])).digest('hex').slice(0, 32);
}

export async function getSmileTicketCheckoutAttempt(userId: string, eventId: string, key: string) {
  const hold = await prisma.smileTicketCheckout.findFirst({
    where: { eventId, payment: { userId, providerReference: checkoutReference(userId, eventId, key) } },
    include: holdInclude,
  });
  return hold ? formatCheckout(hold) : null;
}

export async function beginSmileTicketCheckout(
  userId: string,
  input: CheckoutInput,
  gateway: SmilePayGateway,
  urls: NonNullable<ReturnType<typeof smileSandboxReturnUrls>>,
) {
  const reference = checkoutReference(userId, input.eventId, input.checkoutKey);

  const adjustmentFingerprint = input.adjustments
    ? createHash('sha256').update(JSON.stringify(input.adjustments)).digest('hex')
    : undefined;
  const order = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${input.eventId} FOR UPDATE`;
    const existing = await tx.smileTicketCheckout.findFirst({
      where: { payment: { userId, providerReference: reference } }, include: holdInclude,
    });
    if (existing) {
      if (existing.ticketTierId !== input.ticketTierId || existing.quantity !== input.quantity ||
          ticketPaymentMetadata(existing.payment)?.adjustmentFingerprint !== adjustmentFingerprint) {
        throw Object.assign(new Error('Checkout request changed'), { statusCode: 409 });
      }
      return { hold: existing, start: null };
    }
    const pending = await tx.smileTicketCheckout.findFirst({
      where: { eventId: input.eventId, payment: { userId, status: 'pending' } },
      select: { paymentId: true },
    });
    if (pending) throw Object.assign(new Error('Resume or reconcile your existing checkout first'), { statusCode: 409 });

    await tx.$queryRaw`SELECT id FROM ticket_tiers WHERE id = ${input.ticketTierId} AND "eventId" = ${input.eventId} FOR UPDATE`;
    const now = new Date();
    const [event, tier, buyer] = await Promise.all([
      tx.event.findFirst({
        where: { id: input.eventId, status: 'published', startsAt: { gt: now } },
        select: { id: true, title: true, settings: true, organizerId: true },
      }),
      tx.ticketTier.findFirst({ where: { id: input.ticketTierId, eventId: input.eventId } }),
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } }),
    ]);
    if (!buyer.emailVerifiedAt) throw Object.assign(new Error('Verify your email before paying for tickets'), { statusCode: 403 });
    if (!event || !tier) throw Object.assign(new Error('Event or tier is unavailable'), { statusCode: 404 });
    if (tier.price.lte(0) || tier.currency !== 'USD') {
      throw Object.assign(new Error('Sandbox checkout is available for paid USD tiers'), { statusCode: 409 });
    }
    if ((tier.saleStartsAt && tier.saleStartsAt > now) || (tier.saleEndsAt && tier.saleEndsAt <= now)) {
      throw Object.assign(new Error('This tier is outside its sale window'), { statusCode: 409 });
    }
    const subtotal = tier.price.mul(input.quantity);
    if (subtotal.gt('99999999.99')) throw Object.assign(new Error('The order amount is outside the supported range'), { statusCode: 400 });
    const quote = input.adjustments ? await pricePartialTicketOrder(tx, userId, subtotal.mul(100).toNumber(), input.adjustments) : null;
    const amount = quote ? new Prisma.Decimal(quote.remainingDueMinor).div(100) : subtotal;
    await enforceTicketAccountLimit(tx, event, userId, input.quantity);
    await reserveTicketStock(tx, event.id, tier.id, input.quantity);
    const hold = await tx.smileTicketCheckout.create({
      data: {
        event: { connect: { id: event.id } }, ticketTier: { connect: { id: tier.id } }, quantity: input.quantity,
        payment: { create: {
          userId, eventId: event.id, providerReference: reference, amount, currency: 'USD',
          paymentMethod: 'smilepay_zw', status: quote ? 'processing' : 'pending',
          metadataJson: quote ? {
            type: 'sandbox_partial_ticket_checkout', adjustmentFingerprint,
            subtotalMinor: quote.subtotalMinor, discountMinor: quote.discountMinor, giftAppliedMinor: quote.giftAppliedMinor,
          } : { type: 'sandbox_ticket_checkout' },
        } },
      },
      include: holdInclude,
    });
    if (quote) {
      await reservePartialTicketSavings(tx, hold.payment, event, quote);
      hold.payment = await tx.payment.update({ where: { id: hold.paymentId }, data: { status: 'pending' } });
    }
    return { hold, start: { buyerEmail: buyer.email, title: event.title, description: `${input.quantity} × ${tier.name}` } };
  });

  if (!order.start) return formatCheckout(order.hold);
  const returnUrl = new URL('/event/' + encodeURIComponent(input.eventId), urls.frontendUrl);
  returnUrl.searchParams.set('checkout', order.hold.paymentId);
  let redirectUrl: string;
  try {
    redirectUrl = await gateway.initiate({
      ...order.start, reference, amountMinor: order.hold.payment.amount.mul(100).toNumber(),
      returnUrl: returnUrl.href, resultUrl: urls.resultUrl,
    });
  } catch {
    // A timeout is ambiguous. Preserve the order and stock until the gateway reports a final state.
    return formatCheckout(order.hold);
  }

  const updated = await prisma.smileTicketCheckout.update({
    where: { paymentId: order.hold.paymentId }, data: { redirectUrl }, include: holdInclude,
  });
  return formatCheckout(updated);
}

export async function getPendingSmileTicketCheckout(userId: string, eventId: string) {
  const pending = await prisma.smileTicketCheckout.findFirst({
    where: { eventId, payment: { userId, status: 'pending' } },
    orderBy: { payment: { createdAt: 'desc' } }, include: holdInclude,
  });
  return pending ? formatCheckout(pending) : null;
}

export async function refreshSmileTicketCheckout(criteria: Prisma.SmileTicketCheckoutWhereInput, gateway: SmilePayGateway) {
  const initial = await prisma.smileTicketCheckout.findFirst({ where: criteria, include: holdInclude });
  if (!initial) return null;
  const reference = initial.payment.providerReference;
  if (initial.payment.status !== 'pending' || !reference) return formatCheckout(initial);

  const evidence = await gateway.status(reference);
  if (evidence.reference !== reference) throw Object.assign(new Error('Checkout reference did not match'), { statusCode: 502 });
  if (evidence.state === 'pending') return formatCheckout(initial);
  if (evidence.state === 'paid' && (evidence.currency !== initial.payment.currency ||
      evidence.amountMinor !== initial.payment.amount.mul(100).toNumber())) {
    throw Object.assign(new Error('Checkout amount or currency did not match'), { statusCode: 502 });
  }

  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${initial.eventId} FOR UPDATE`;
    const hold = await tx.smileTicketCheckout.findUniqueOrThrow({ where: { paymentId: initial.paymentId }, include: holdInclude });
    if (hold.payment.status !== 'pending') return formatCheckout(hold);
    const metadata = ticketPaymentMetadata(hold.payment);
    if (evidence.state === 'failed') {
      await tx.ticketTier.update({
        where: { id: hold.ticketTierId }, data: { remainingSupply: { increment: hold.quantity } },
      });
      if (metadata?.type === 'sandbox_partial_ticket_checkout') await releasePartialTicketSavings(tx, hold.paymentId);
      await tx.smileTicketCheckout.update({ where: { paymentId: hold.paymentId }, data: { releasedAt: new Date() } });
      const payment = await tx.payment.update({ where: { id: hold.paymentId }, data: { status: 'failed' } });
      return formatCheckout({ ...hold, payment });
    }
    const unitPrice = hold.payment.amount.add(new Prisma.Decimal(metadata?.giftAppliedMinor ?? 0).div(100)).div(hold.quantity);
    const originalPrice = metadata?.subtotalMinor === undefined
      ? unitPrice : new Prisma.Decimal(metadata.subtotalMinor).div(100).div(hold.quantity);
    const issued = await issueReservedTickets(tx, {
      eventId: hold.eventId, ticketTierId: hold.ticketTierId,
      purchaserId: hold.payment.userId, quantity: hold.quantity, purchasePrice: unitPrice,
    }, originalPrice);
    const payment = await tx.payment.update({
      where: { id: hold.paymentId }, data: { status: 'completed', ticketIdsJson: issued.map(ticket => ticket.id) },
    });
    return formatCheckout({ ...hold, payment });
  });
}
