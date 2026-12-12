import prisma from '../lib/prisma';
import { giftReceivedTemplate } from '../lib/email';
import { dispatchGiftNotification } from '../lib/queue';

// Only funded, due, unclaimed gifts are eligible. Stable queue IDs deduplicate
// overlapping reconciliation runs. Submission is not proof of email delivery.
export async function reconcileScheduledGiftDelivery(now = new Date(), dispatch: typeof dispatchGiftNotification = dispatchGiftNotification) {
  const cards = await prisma.giftCard.findMany({
    where: { deliveryAt: { lte: now }, ownerId: null, revokedAt: null,
      notificationSubmittedAt: null, payment: { status: 'completed' },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    orderBy: [{ deliveryAt: 'asc' }, { id: 'asc' }], take: 100,
  });
  for (const card of cards) {
    try {
      const result = await dispatch(card.id, {
        to: card.recipientEmail,
        ...giftReceivedTemplate({ currency: card.currency, amountMinor: card.originalMinor, message: card.message }),
      });
      if (result.queued) await prisma.giftCard.updateMany({
        where: { id: card.id, notificationSubmittedAt: null },
        data: { notificationSubmittedAt: new Date(), notificationFailedAt: null },
      });
    } catch {
      console.warn('Scheduled gift notification submission failed', card.id);
    }
  }
}
