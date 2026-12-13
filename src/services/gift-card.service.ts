import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { validateGiftPaymentConfirmation } from './gift-payment-verification';
import prisma from '../lib/prisma';

const released = (now: Date): Prisma.GiftCardWhereInput => ({ OR: [{ deliveryAt: null }, { deliveryAt: { lte: now } }] });

const unavailable = () => Object.assign(new Error('Gift code is invalid or unavailable'), { statusCode: 400 });

export async function getGiftWallet(userId: string) {
  const [received, sent] = await Promise.all([
    prisma.giftCard.findMany({ where: { ownerId: userId, AND: [released(new Date())] }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, currency: true, originalMinor: true, balanceMinor: true, scope: true, brandedProductSnapshot: true, merchantRestrictions: { select: { merchant: { select: { id: true, displayName: true, status: true } } } }, organizerId: true, eventId: true, design: true, message: true, createdAt: true, expiresAt: true, revokedAt: true,
        entries: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, deltaMinor: true, kind: true, createdAt: true } } } }),
    prisma.giftCard.findMany({ where: { purchaserId: userId }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, recipientEmail: true, ownerId: true, currency: true, originalMinor: true, scope: true, brandedProductSnapshot: true, merchantRestrictions: { select: { merchant: { select: { id: true, displayName: true, status: true } } } }, design: true, createdAt: true, expiresAt: true, revokedAt: true, deliveryAt: true, notificationSubmittedAt: true, notificationFailedAt: true } }),
  ]);
  return { received, sent: sent.map(({ ownerId, ...gift }) => ({ ...gift, claimed: ownerId !== null })) };
}

export async function claimGiftCard(userId: string, code: string) {
  const codeHash = createHash('sha256').update(code.trim()).digest('hex');
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) throw Object.assign(new Error('Verify your email before claiming a gift'), { statusCode: 403 });
    const card = await tx.giftCard.findUnique({ where: { codeHash } });
    const now = new Date();
    if (!card || card.recipientEmail.toLowerCase() !== user.email.toLowerCase() || card.revokedAt || (card.deliveryAt && card.deliveryAt > now) || (card.expiresAt && card.expiresAt <= now)) throw unavailable();
    if (card.ownerId === userId) return { id: card.id, status: 'claimed' };
    if (card.ownerId) throw unavailable();
    const result = await tx.giftCard.updateMany({ where: { id: card.id, ownerId: null, revokedAt: null, AND: [released(now)], OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, data: { ownerId: userId } });
    if (result.count !== 1) throw unavailable();
    await tx.giftCardEntry.create({ data: { giftCardId: card.id, operationKey: 'claim:' + card.id, deltaMinor: 0, kind: 'claim' } });
    return { id: card.id, status: 'claimed' };
  });
}


const giftMetadata = z.object({
  type: z.literal('gift_card'),
  deliveryAt: z.string().datetime().optional(),
  recipientEmail: z.string().email().max(254),
  design: z.enum(['Signature', 'Celebrate', 'Night out']),
  message: z.string().max(240).optional(),
  scope: z.enum(['universal', 'organizer', 'event', 'multi_store']),
  brandedProduct: z.object({id:z.string().min(1).max(128),title:z.string().max(100),terms:z.string().max(4000),brandColor:z.string().regex(/^#[0-9a-fA-F]{6}$/),accentColor:z.string().regex(/^#[0-9a-fA-F]{6}$/),logoUrl:z.string().url().startsWith('https://').nullable(),backgroundUrl:z.string().url().startsWith('https://').nullable()}).strict().optional(),
  merchantIds: z.array(z.string().min(1).max(128)).min(1).max(20).optional(),
  organizerId: z.string().min(1).optional(),
  eventId: z.string().min(1).optional(),
}).refine(m=>!m.brandedProduct||(m.scope==='multi_store'&&m.merchantIds?.length===1)).refine(m => m.scope === 'multi_store' ? !!m.merchantIds?.length && !m.organizerId && !m.eventId : !m.merchantIds && (m.scope === 'universal' ? !m.organizerId && !m.eventId : m.scope === 'organizer' ? !!m.organizerId && !m.eventId : !!m.organizerId && !!m.eventId));

// Internal fulfillment only. Callers must first verify payment with the provider.
// The code is returned only to the trusted delivery caller, never to a wallet API.
export async function issueVerifiedGift(paymentId: string) {
  try {
    return await prisma.$transaction(async tx => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.status !== 'completed') throw new Error('Gift payment is not confirmed');
    const meta = giftMetadata.parse(payment.metadataJson);
    if (payment.currency !== 'USD') throw new Error('Unsupported gift currency');
    const minor = Number(payment.amount.mul(100).toString());
    if (!Number.isSafeInteger(minor) || minor < 100 || minor > 100000) throw new Error('Invalid gift value');
    const existing = await tx.giftCard.findUnique({ where: { paymentId } });
    if (existing) return { id: existing.id, code: null };
    if (meta.scope === 'event') {
      const event = await tx.event.findUnique({ where: { id: meta.eventId! }, select: { organizerId: true } });
      if (!event || event.organizerId !== meta.organizerId) throw new Error('Invalid gift event restriction');
    }
    const merchantIds = [...new Set(meta.merchantIds ?? [])];
    if (meta.scope === 'multi_store' && await tx.merchant.count({where:{id:{in:merchantIds},status:'verified',branches:{some:{active:true}},giftProducts:{some:{status:'published',kind:'stored_value'}}}}) !== merchantIds.length) throw new Error('Selected merchant unavailable');
    const code = randomBytes(32).toString('hex');
    const card = await tx.giftCard.create({ data: {
      paymentId, purchaserId: payment.userId, recipientEmail: meta.recipientEmail.trim().toLowerCase(),
      codeHash: createHash('sha256').update(code).digest('hex'), currency: payment.currency,
      originalMinor: minor, balanceMinor: minor, scope: meta.scope, organizerId: meta.organizerId, eventId: meta.eventId, design: meta.design, message: meta.message, deliveryAt: meta.deliveryAt ? new Date(meta.deliveryAt) : null,
      ...(meta.brandedProduct ? {brandedProductSnapshot:meta.brandedProduct} : {}),
      ...(meta.scope === 'multi_store' ? {merchantRestrictions:{create:merchantIds.map(merchantId=>({merchantId}))}} : {}),
      entries: { create: { operationKey: 'issue:' + paymentId, deltaMinor: minor, kind: 'issue' } },
    } });
    return { id: card.id, code };
    });
  } catch (error) {
    // A concurrent fulfillment can win the unique paymentId constraint.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.giftCard.findUnique({ where: { paymentId } });
      if (existing) return { id: existing.id, code: null };
    }
    throw error;
  }
}


// Recipient recovery uses verified account ownership, not reversible stored secrets.
export async function recoverReceivedGift(userId: string, giftId: string) {
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) throw Object.assign(new Error('Verify your email before claiming a gift'), { statusCode: 403 });
    const card = await tx.giftCard.findUnique({ where: { id: giftId } });
    const now = new Date();
    if (!card || card.recipientEmail.toLowerCase() !== user.email.toLowerCase() || card.revokedAt || (card.deliveryAt && card.deliveryAt > now) || (card.expiresAt && card.expiresAt <= now)) throw unavailable();
    if (card.ownerId === userId) return { id: card.id, status: 'claimed' };
    if (card.ownerId) throw unavailable();
    const updated = await tx.giftCard.updateMany({ where: { id: giftId, ownerId: null, recipientEmail: card.recipientEmail, revokedAt: null, AND: [released(now)], OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, data: { ownerId: userId } });
    if (updated.count !== 1) throw unavailable();
    await tx.giftCardEntry.create({ data: { giftCardId: giftId, operationKey: 'claim:' + giftId, deltaMinor: 0, kind: 'claim' } });
    return { id: giftId, status: 'claimed' };
  });
}

export async function listUnclaimedGifts(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
  if (!user?.emailVerifiedAt) return [];
  return prisma.giftCard.findMany({
    where: { recipientEmail: { equals: user.email, mode: 'insensitive' }, ownerId: null, revokedAt: null, AND: [released(new Date())], OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true, currency: true, originalMinor: true, scope: true, brandedProductSnapshot: true, merchantRestrictions: { select: { merchant: { select: { id: true, displayName: true, status: true } } } }, design: true, message: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' }, take: 100,
  });
}


// Quote only: does not create a payment or reserve funds.
// Provider adapters must revalidate this input before initiating payment.
export const giftQuoteInput = z.object({
  amountMinor: z.number().int().min(100).max(100000),
  currency: z.literal('USD'),
  recipientEmail: z.string().trim().email().max(254),
  design: z.enum(['Signature', 'Celebrate', 'Night out']),
  message: z.string().max(240).optional(),
  scope: z.enum(['universal', 'organizer', 'event']),
  targetId: z.string().min(1).max(128).optional(),
  deliveryAt: z.string().datetime().optional(),
}).strict().refine(g => g.scope === 'universal' ? !g.targetId : !!g.targetId, { message: 'Invalid gift target' });

async function validateGiftPurchase(input: unknown) {
  const gift = giftQuoteInput.parse(input);
  if (gift.deliveryAt) {
    const delay = Date.parse(gift.deliveryAt) - Date.now();
    if (delay < 60_000 || delay > 365 * 86400_000) throw Object.assign(new Error('Choose a delivery time between one minute and one year ahead'), { statusCode: 400 });
  }
  let targetName: string | null = null;
  let organizerId: string | undefined;
  if (gift.scope === 'event') {
    const event = await prisma.event.findFirst({ where: { id: gift.targetId, status: 'published', startsAt: { gt: new Date() } }, select: { title: true, organizerId: true } });
    if (!event) throw Object.assign(new Error('Event unavailable'), { statusCode: 400 });
    targetName = event.title;
    organizerId = event.organizerId;
  } else if (gift.scope === 'organizer') {
    const organizer = await prisma.organizerProfile.findFirst({ where: { id: gift.targetId, events: { some: { status: 'published', startsAt: { gt: new Date() } } } }, select: { id: true, businessName: true } });
    if (!organizer) throw Object.assign(new Error('Organizer unavailable'), { statusCode: 400 });
    targetName = organizer.businessName;
    organizerId = organizer.id;
  }
  return { gift: { ...gift, recipientEmail: gift.recipientEmail.toLowerCase() }, targetName, organizerId };
}

export async function prepareGiftQuote(input: unknown) {
  const { gift, targetName } = await validateGiftPurchase(input);
  return {
    gift,
    targetName,
    giftValueMinor: gift.amountMinor,
    currency: gift.currency,
    paymentAvailable: false,
    // Do not promise a final charge before provider fees and availability are known.
    finalChargeMinor: null,
    scheduledDeliveryAvailable: false,
    scheduledDeliveryPreviewAvailable: true,
  };
}


export async function prepareTick3tGiftFunding(userId: string, input: unknown) {
  const buyer = await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  if (!buyer?.emailVerifiedAt) {
    throw Object.assign(new Error('Verify your email before buying a gift card'), { statusCode: 403 });
  }
  const { gift, organizerId } = await validateGiftPurchase(input);
  const { scope, targetId, recipientEmail, design, message, deliveryAt, amountMinor, currency } = gift;
  const metadata = giftMetadata.parse({
    type: 'gift_card', scope, recipientEmail, design, message, deliveryAt, organizerId,
    eventId: scope === 'event' ? targetId : undefined,
  });
  return { metadata, amountMinor, currency };
}

// Discovery is deliberately limited to published future events.
// Eligibility for actual stored-value issuance remains a separate policy.
export async function getGiftCatalogue() {
  const events = await prisma.event.findMany({
    where: { status: 'published', startsAt: { gt: new Date() } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: 100,
    select: { id: true, title: true, startsAt: true, organizer: { select: { id: true, businessName: true } } },
  });
  const organizers = Array.from(new Map(events.map(e => [e.organizer.id, e.organizer])).values());
  return { events, organizers, restrictedPurchasesAvailable: false };
}


export async function getVoucherTicketTiers(eventId: string) {
  const now = new Date();
  const tiers = await prisma.ticketTier.findMany({
    where: { eventId, event: { status: 'published', startsAt: { gt: now } }, remainingSupply: { gt: 0 },
      AND: [{ OR: [{ saleStartsAt: null }, { saleStartsAt: { lte: now } }] }, { OR: [{ saleEndsAt: null }, { saleEndsAt: { gt: now } }] }] },
    select: { id: true, name: true, price: true, currency: true, remainingSupply: true },
    orderBy: [{ price: 'asc' }, { id: 'asc' }], take: 100,
  });
  return { tiers: tiers.map(t => ({ id: t.id, name: t.name, currency: t.currency, priceMinor: Number(t.price.mul(100).toString()), maxQuantity: Math.min(10, t.remainingSupply) })) };
}


// Read-only checkout eligibility. Never reserves or deducts funds.
export async function previewGiftSpend(userId: string, input: unknown) {
  const data = z.object({
    giftId: z.string().min(1).max(128),
    eventId: z.string().min(1).max(128),
    ticketTierId: z.string().min(1).max(128),
    quantity: z.number().int().min(1).max(10),
  }).strict().parse(input);
  const [card, tier] = await Promise.all([
    prisma.giftCard.findFirst({ where: { id: data.giftId, ownerId: userId } }),
    prisma.ticketTier.findUnique({ where: { id: data.ticketTierId }, include: { event: true } }),
  ]);
  const now = new Date();
  if (!card || !tier || card.revokedAt || (card.deliveryAt && card.deliveryAt > now) || (card.expiresAt && card.expiresAt <= now) ||
      card.balanceMinor <= 0 || card.currency !== tier.currency ||
      tier.eventId !== data.eventId || tier.event.status !== 'published' || tier.event.startsAt <= now ||
      tier.remainingSupply < data.quantity || (tier.saleStartsAt && tier.saleStartsAt > now) ||
      (tier.saleEndsAt && tier.saleEndsAt <= now) ||
      (card.scope !== 'universal' && card.scope !== 'organizer' && card.scope !== 'event') ||
      (card.scope === 'organizer' && card.organizerId !== tier.event.organizerId) ||
      (card.scope === 'event' && (card.eventId !== tier.eventId || card.organizerId !== tier.event.organizerId))) throw unavailable();
  const subtotalMinor = Number(tier.price.mul(100).mul(data.quantity).toString());
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor <= 0) throw unavailable();
  const appliedMinor = Math.min(card.balanceMinor, subtotalMinor);
  return { currency: card.currency, subtotalMinor, appliedMinor, remainingDueMinor: subtotalMinor - appliedMinor, projectedBalanceMinor: card.balanceMinor - appliedMinor, previewOnly: true };
}


// Internal primitive only: caller must derive the amount from authoritative checkout
// pricing and commit ticket issuance in the same transaction.
export async function debitGiftInTransaction(tx: Prisma.TransactionClient, input: {
  giftId: string; userId: string; paymentId: string; eventId: string;
  organizerId: string; currency: string; amountMinor: number;
}) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || input.amountMinor > 2147483647) throw unavailable();
  const now = new Date();
  const payment = await tx.payment.findFirst({ where: { id: input.paymentId, userId: input.userId, eventId: input.eventId, currency: input.currency, status: 'processing' } });
  if (!payment) throw unavailable();
  const operationKey = 'spend:' + input.paymentId;
  const prior = await tx.giftCardEntry.findUnique({ where: { operationKey } });
  if (prior) {
    if (prior.giftCardId !== input.giftId || prior.deltaMinor !== -input.amountMinor) throw unavailable();
    return prior;
  }
  const updated = await tx.giftCard.updateMany({
    where: { id: input.giftId, ownerId: input.userId, currency: input.currency, revokedAt: null,
      balanceMinor: { gte: input.amountMinor },
      AND: [
        released(now),
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: [{ scope: 'universal', organizerId: null, eventId: null },
          { scope: 'organizer', organizerId: input.organizerId, eventId: null },
          { scope: 'event', organizerId: input.organizerId, eventId: input.eventId }] },
      ],
    },
    data: { balanceMinor: { decrement: input.amountMinor } },
  });
  if (updated.count !== 1) throw unavailable();
  return tx.giftCardEntry.create({ data: { giftCardId: input.giftId, operationKey, deltaMinor: -input.amountMinor, kind: 'spend' } });
}


// Explicit purchaser-triggered notification retry. The recipient is always taken
// from the issued card, never from client input. No plaintext claim code is sent.
export async function resendGiftNotification(userId: string, giftId: string) {
  const card = await prisma.giftCard.findFirst({
    where: { id: giftId, purchaserId: userId, ownerId: null, revokedAt: null,
      AND: [released(new Date())],
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      payment: { status: 'completed' } },
    select: { recipientEmail: true, currency: true, originalMinor: true, message: true },
  });
  if (!card) throw unavailable();
  const { giftReceivedTemplate, sendEmail } = await import('../lib/email');
  try {
    await sendEmail({ to: card.recipientEmail, ...giftReceivedTemplate({ currency: card.currency, amountMinor: card.originalMinor, message: card.message }) });
  } catch (error) {
    await prisma.giftCard.update({ where: { id: giftId }, data: { notificationFailedAt: new Date() } }).catch(() => {});
    throw error;
  }
  await prisma.giftCard.update({ where: { id: giftId }, data: { notificationSubmittedAt: new Date(), notificationFailedAt: null } });
  return { status: 'submitted' };
}


// Trusted provider adapter entry point only. Evidence must already be authenticated.
// No HTTP route may accept raw customer evidence for this operation.
export async function confirmGiftFunding(paymentId: string, evidence: unknown, options: { notify?: boolean } = {}) {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment || !payment.providerReference || !['pending', 'completed'].includes(payment.status)) throw unavailable();
  giftMetadata.parse(payment.metadataJson);
  validateGiftPaymentConfirmation({
    reference: payment.providerReference,
    currency: payment.currency,
    amountMinor: Number(payment.amount.mul(100).toString()),
  }, evidence);
  if (payment.status === 'pending') {
    const updated = await prisma.payment.updateMany({
      where: { id: payment.id, status: 'pending', providerReference: payment.providerReference, amount: payment.amount, currency: payment.currency },
      data: { status: 'completed' },
    });
    if (!updated.count) {
      const fresh = await prisma.payment.findUnique({ where: { id: payment.id } });
      if (fresh?.status !== 'completed' || fresh.providerReference !== payment.providerReference || !fresh.amount.equals(payment.amount) || fresh.currency !== payment.currency) throw unavailable();
    }
  }
  // Retrying verified evidence also repairs a crash between confirmation and issuance.
  const gift = await issueVerifiedGift(payment.id);
  if (options.notify === false) return { giftId: gift.id, status: 'issued' };
  // Funding success is independent of notification availability.
  // Repeated trusted confirmations can retry queue submission.
  try {
    const card = await prisma.giftCard.findUniqueOrThrow({ where: { id: gift.id } });
    if (!card.ownerId && !card.revokedAt && (!card.deliveryAt || card.deliveryAt <= new Date()) && (!card.expiresAt || card.expiresAt > new Date())) {
      const { giftReceivedTemplate } = await import('../lib/email');
      const { dispatchGiftNotification } = await import('../lib/queue');
      const delivery = await dispatchGiftNotification(card.id, { to: card.recipientEmail, ...giftReceivedTemplate({ currency: card.currency, amountMinor: card.originalMinor, message: card.message }) });
      await prisma.giftCard.update({ where: { id: gift.id }, data: delivery.queued ? { notificationSubmittedAt: new Date(), notificationFailedAt: null } : { notificationFailedAt: new Date() } });
    }
  } catch {
    // Purchaser resend and verified recipient recovery remain available.
    console.warn('Initial gift notification submission failed', gift.id);
    await prisma.giftCard.update({ where: { id: gift.id }, data: { notificationFailedAt: new Date() } }).catch(() => {});
  }
  return { giftId: gift.id, status: 'issued' };
}

// Only the purchaser may move an unreleased, funded gift. The conditional
// update prevents rescheduling after release or concurrent claiming.
export async function rescheduleGiftDelivery(userId: string, giftId: string, raw: unknown) {
  const input = z.object({ deliveryAt: z.string().datetime() }).strict().parse(raw);
  const now = new Date();
  const deliveryAt = new Date(input.deliveryAt);
  const delay = deliveryAt.getTime() - now.getTime();
  if (delay < 60_000 || delay > 365 * 86400_000) throw unavailable();
  const result = await prisma.giftCard.updateMany({
    where: { id: giftId, purchaserId: userId, ownerId: null, revokedAt: null,
      deliveryAt: { gt: now }, notificationSubmittedAt: null,
      payment: { status: 'completed' },
      OR: [{ expiresAt: null }, { expiresAt: { gt: deliveryAt } }] },
    data: { deliveryAt },
  });
  if (result.count !== 1) throw unavailable();
  return { id: giftId, deliveryAt };
}
