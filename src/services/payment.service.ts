import { onSale } from '../lib/sale-window';
import {confirmPaynowGiftCallback} from './gift-provider-adapter';
import { randomBytes } from 'crypto';
import prisma from '../lib/prisma';
import { initiatePaynowPayment, queryPaynowStatus, verifyPaynowWebhook } from '../lib/paynow';
import { issueTickets } from './ticket.service';
import { completeResalePurchase } from './marketplace.service';
import { calculateFeeBreakdown } from './payout.service';

// ─── Initiate PayNow payment (primary ticket purchase) ───────────────────────

export async function initiateTicketPurchase(opts: {
  userId: string;
  eventId: string;
  ticketTierId: string;
  quantity: number;
  email: string;
  phone?: string;
  ownerWalletAddress?: string;
}) {
  const tier = await prisma.ticketTier.findUnique({
    where: { id: opts.ticketTierId },
    include: { event: true },
  });

  if (!tier) throw Object.assign(new Error('Ticket tier not found'), { statusCode: 404 });
  if (tier.eventId !== opts.eventId) throw Object.assign(new Error('Invalid tier for event'), { statusCode: 400 });
  if (tier.remainingSupply < opts.quantity) {
    throw Object.assign(new Error(`Only ${tier.remainingSupply} tickets remaining`), { statusCode: 400 });
  }
  if (tier.event.status !== 'published' || tier.event.startsAt <= new Date() || !onSale(tier, new Date())) {
    throw Object.assign(new Error('Event is not available for purchase'), { statusCode: 400 });
  }

  // Block duplicate in-flight purchases of the same tier by the same user
  const existingPending = await prisma.payment.findFirst({
    where: {
      userId: opts.userId,
      status: 'pending',
      metadataJson: { path: ['ticketTierId'], equals: opts.ticketTierId },
    },
  });
  if (existingPending) {
    throw Object.assign(new Error('You already have a pending payment for this tier'), { statusCode: 409 });
  }

  const amount = Number(tier.price) * opts.quantity;
  const reference = `T3-${randomBytes(6).toString('hex').toUpperCase()}`;

  // Create pending payment record
  const payment = await prisma.payment.create({
    data: {
      userId: opts.userId,
      eventId: opts.eventId,
      amount,
      currency: tier.currency,
      paymentMethod: 'paynow_zw',
      status: 'pending',
      metadataJson: {
        type: 'ticket_purchase',
        ticketTierId: opts.ticketTierId,
        quantity: opts.quantity,
        ownerWalletAddress: opts.ownerWalletAddress,
      } as any,
    },
  });

  // Initiate PayNow
  const result = await initiatePaynowPayment({
    reference: `${reference}-${payment.id}`,
    email: opts.email,
    amount,
    description: `${opts.quantity}x ${tier.name} — ${tier.event.title}`,
    phone: opts.phone,
  });

  if (!result.success) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
    throw Object.assign(new Error(result.error ?? 'Payment initiation failed'), { statusCode: 502 });
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: { providerReference: result.reference, paynowPollUrl: result.pollUrl },
  });

  return {
    paymentId: payment.id,
    redirectUrl: result.redirectUrl,
    pollUrl: result.pollUrl,
    amount,
    reference,
  };
}

// ─── Idempotent ticket issuance ───────────────────────────────────────────────
// Uses atomic updateMany(WHERE status=pending) as a distributed lock.
// Only one caller (webhook OR polling) will win the race — the other finds 0 rows updated.

async function fulfillTicketPurchase(payment: {
  id: string;
  userId: string;
  eventId: string | null;
  amount: any;
  metadataJson: any;
}): Promise<{ tickets: string[] } | null> {
  // Atomic claim: only proceed if we transition from pending → processing
  const claimed = await prisma.payment.updateMany({
    where: { id: payment.id, status: 'pending' },
    data: { status: 'processing' },
  });
  if (claimed.count === 0) return null; // already in-flight or completed elsewhere

  try {
    const meta = payment.metadataJson as any;
    const tickets = await issueTickets({
      eventId: payment.eventId!,
      ticketTierId: meta.ticketTierId,
      purchaserId: payment.userId,
      quantity: meta.quantity,
      purchasePrice: Number(payment.amount) / meta.quantity,
      ownerWalletAddress: meta.ownerWalletAddress,
      paymentId: payment.id,
    });

    // Record fee breakdown — recipientId is the event organiser
    const event = await prisma.event.findUnique({
      where: { id: payment.eventId! },
      select: { organizerId: true },
    });
    const { platformFeeAmount, recipientAmount } = calculateFeeBreakdown(Number(payment.amount));

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: 'completed',
        ticketIdsJson: tickets.map((t) => t.id) as any,
        platformFeeAmount,
        recipientId: event?.organizerId ?? null,
        recipientAmount,
      },
    });

    return { tickets: tickets.map((t) => t.id) };
  } catch (err) {
    // Revert to failed so the user/support can retry
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });
    throw err;
  }
}

// ─── Check payment status (client-side polling) ───────────────────────────────

export async function checkPaymentStatus(paymentId: string, userId: string) {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw Object.assign(new Error('Payment not found'), { statusCode: 404 });
  if (payment.userId !== userId) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });

  if (payment.status === 'completed') {
    return { status: 'completed', tickets: payment.ticketIdsJson };
  }
  if (payment.status === 'failed') return { status: 'failed' };
  if (payment.status === 'processing') return { status: 'processing' };

  if (!payment.paynowPollUrl) return { status: payment.status };

  const paynowStatus = await queryPaynowStatus(payment.paynowPollUrl);

  if (paynowStatus.paid) {
    const meta = payment.metadataJson as any;

    if (meta?.type === 'resale' || meta?.type === 'resale_offer') {
      await completeResalePurchase(payment.id);
      return { status: 'completed' };
    }

    // Gift payments must never fall through to ticket fulfillment.
    if (meta?.type === 'gift_card' || meta?.type === 'retail_voucher' || meta?.type === 'covered_checkout') {
      return { status: payment.status };
    }
    // Primary ticket purchase
    const result = await fulfillTicketPurchase(payment);
    if (result === null) {
      // Already being processed — re-fetch final status
      const fresh = await prisma.payment.findUnique({ where: { id: paymentId } });
      return { status: fresh?.status ?? 'processing', tickets: fresh?.ticketIdsJson };
    }
    return { status: 'completed', tickets: result.tickets };
  }

  return { status: paynowStatus.status };
}

// ─── PayNow webhook handler ───────────────────────────────────────────────────

export async function handlePaynowWebhook(body: Record<string, string>) {
  if (!verifyPaynowWebhook(body)) {
    throw Object.assign(new Error('Invalid webhook signature'), { statusCode: 400 });
  }

  const { reference, status } = body;
  if (!reference) return { received: true };

  // Extract payment ID from reference format: T3-XXXXXX-{paymentId}
  const parts = reference.split('-');
  const paymentId = parts[parts.length - 1];

  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.paymentMethod !== 'paynow_zw') return { received: true };

  const isPaid = status?.toLowerCase() === 'paid' || status?.toLowerCase() === 'awaiting delivery';

  if (isPaid) {
    // Validate that the callback's merchant reference and amount match the stored payment record.
    // body.reference is the merchant reference we sent at initiation (stored as providerReference).
    // body.paynowreference is PayNow's internal gateway reference — stored separately if needed.
    const callbackRef = body.reference; // merchant reference — compare like-for-like
    const callbackAmount = body.amount;
    if (payment.providerReference && callbackRef && payment.providerReference !== callbackRef) {
      console.warn(`[Webhook] Merchant reference mismatch for payment ${paymentId}: stored=${payment.providerReference} callback=${callbackRef}`);
      return { received: true }; // drop silently — do not mark failed (could be a retransmit for another payment)
    }
    if (callbackAmount) {
      const expectedCents = Math.round(Number(payment.amount) * 100);
      const callbackCents = Math.round(parseFloat(callbackAmount) * 100);
      if (Math.abs(expectedCents - callbackCents) > 1) { // 1 cent tolerance for floating point
        console.error(`[Webhook] Amount mismatch for payment ${paymentId}: expected=${payment.amount} callback=${callbackAmount}`);
        return { received: true }; // drop — possible replay or tampered amount
      }
    }

    const meta = payment.metadataJson as any;

    if (meta?.type === 'resale' || meta?.type === 'resale_offer') {
      await completeResalePurchase(payment.id);
      return { received: true };
    }

    if (meta?.type === 'gift_card' || meta?.type === 'retail_voucher') {
      if(process.env.NODE_ENV==='test'&&process.env.GIFT_FUNDING_TEST_ENABLED==='true'&&status?.toLowerCase()==='paid'){
        await confirmPaynowGiftCallback(payment.id,body);
      }
      return { received: true };
    }
    if (meta?.type === 'covered_checkout') return { received: true };
    if (payment.status === 'pending') {
      await fulfillTicketPurchase(payment).catch((err) => {
        console.error('[Webhook] Ticket fulfillment failed:', err.message);
      });
    }
  } else if (payment.status === 'pending' || payment.status === 'processing') {
    const meta = payment.metadataJson as any;
    if (meta?.type === 'gift_card' || meta?.type === 'retail_voucher' || meta?.type === 'covered_checkout') return { received: true };
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'failed' } });

    // Release listing reservation for resale payments so the market is not blocked
    if (meta?.listingId && (meta?.type === 'resale' || meta?.type === 'resale_offer')) {
      await prisma.marketplaceListing.updateMany({
        where: { id: meta.listingId, status: 'reserved' },
        data: { status: 'active' },
      });
      // For offer-based failures: reset offer to pending so negotiations can resume
      if (meta?.type === 'resale_offer' && meta?.offerId) {
        await prisma.marketplaceOffer.updateMany({
          where: { id: meta.offerId, status: 'accepted' },
          data: { status: 'pending' },
        });
      }
    }
  }

  return { received: true };
}

// ─── Payout helpers — delegated to payout.service ────────────────────────────
// Kept here for backwards compatibility with existing route imports.

export { requestPayout, getPayoutHistory as getOrganizerPayouts } from './payout.service';
