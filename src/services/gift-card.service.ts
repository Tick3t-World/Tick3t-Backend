import { createHash } from 'crypto';
import prisma from '../lib/prisma';

const unavailable = () => Object.assign(new Error('Gift code is invalid or unavailable'), { statusCode: 400 });

export async function getGiftWallet(userId: string) {
  const [received, sent] = await Promise.all([
    prisma.giftCard.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, currency: true, originalMinor: true, balanceMinor: true, scope: true, organizerId: true, eventId: true, design: true, message: true, createdAt: true, expiresAt: true, revokedAt: true,
        entries: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, deltaMinor: true, kind: true, createdAt: true } } } }),
    prisma.giftCard.findMany({ where: { purchaserId: userId }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, recipientEmail: true, currency: true, originalMinor: true, scope: true, design: true, createdAt: true, expiresAt: true, revokedAt: true } }),
  ]);
  return { received, sent };
}

export async function claimGiftCard(userId: string, code: string) {
  const codeHash = createHash('sha256').update(code.trim()).digest('hex');
  return prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) throw Object.assign(new Error('Verify your email before claiming a gift'), { statusCode: 403 });
    const card = await tx.giftCard.findUnique({ where: { codeHash } });
    const now = new Date();
    if (!card || card.recipientEmail.toLowerCase() !== user.email.toLowerCase() || card.revokedAt || (card.expiresAt && card.expiresAt <= now)) throw unavailable();
    if (card.ownerId === userId) return { id: card.id, status: 'claimed' };
    if (card.ownerId) throw unavailable();
    const result = await tx.giftCard.updateMany({ where: { id: card.id, ownerId: null, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, data: { ownerId: userId } });
    if (result.count !== 1) throw unavailable();
    await tx.giftCardEntry.create({ data: { giftCardId: card.id, operationKey: 'claim:' + card.id, deltaMinor: 0, kind: 'claim' } });
    return { id: card.id, status: 'claimed' };
  });
}
