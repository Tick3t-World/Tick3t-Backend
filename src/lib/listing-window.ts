import type { Prisma } from '@prisma/client';

// Called inside the owner's transaction after locking the ticket. Never clear a
// reservation here. Payment reconciliation or explicit offer release owns it.
export async function expireActiveListing(tx: Prisma.TransactionClient, ticketId: string, now: Date) {
  const expired = await tx.marketplaceListing.updateMany({
    where: { ticketId, status: 'active', expiresAt: { lte: now } },
    data: { status: 'expired' },
  });
  if (expired.count) {
    await tx.marketplaceOffer.updateMany({
      where: { listing: { ticketId }, status: 'pending' },
      data: { status: 'rejected', respondedAt: now },
    });
  }
}

export function openListingWindow(now: Date) {
  return {
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    ticket: { status: 'valid' as const, event: { status: 'published' as const, startsAt: { gt: now } } },
  };
}
