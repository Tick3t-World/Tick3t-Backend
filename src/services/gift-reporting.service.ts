import prisma from '../lib/prisma';

// Internal reporting only; never treat stored-value funding as ticket revenue.
export async function getGiftLiabilitySummary() {
  return prisma.$transaction(async tx => {
    const cards = await tx.giftCard.aggregate({
      where: { currency: 'USD' },
      _sum: { originalMinor: true, balanceMinor: true },
    });
    const entries = await tx.giftCardEntry.groupBy({
      by: ['kind'],
      where: { card: { currency: 'USD' } },
      _sum: { deltaMinor: true },
    });
    const ledgerBalanceMinor = entries.reduce((sum, entry) => sum + (entry._sum.deltaMinor ?? 0), 0);
    const outstandingMinor = cards._sum.balanceMinor ?? 0;
    return {
      currency: 'USD',
      issuedMinor: cards._sum.originalMinor ?? 0,
      outstandingMinor,
      ledgerBalanceMinor,
      differenceMinor: outstandingMinor - ledgerBalanceMinor,
      entries: entries.map(entry => ({ kind: entry.kind, deltaMinor: entry._sum.deltaMinor ?? 0 })),
    };
  }, { isolationLevel: 'RepeatableRead' });
}
