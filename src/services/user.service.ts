import type { NotificationType, Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { uploadImage } from '../lib/storage';

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, role: true, organizerProfile: true },
  });
  if (!user) throw Object.assign(new Error('User not found'), { statusCode: 404 });
  const { passwordHash, ...safe } = user;
  return safe;
}

export async function updateProfile(userId: string, input: {
  displayName?: string;
  bio?: string;
  phone?: string;
  tonWalletAddress?: string;
  bannerUrl?: null;
  notificationPreferences?: Record<string, boolean>;
  socialHandles?: Record<string, string>;
  primarySocial?: string | null;
  socialChange?: { platform: 'instagram' | 'twitter'; handle: string | null };
}) {
  const { socialChange, socialHandles, primarySocial, ...data } = input;
  const where = { id: userId };
  if (!socialChange && !socialHandles && primarySocial === undefined) {
    return prisma.profile.update({ where, data });
  }

  // Serialize edits from different devices before merging a single platform.
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM profiles WHERE id = ${userId} FOR UPDATE`;
    const current = await tx.profile.findUniqueOrThrow({ where });
    const handles = { ...(socialHandles ?? current.socialHandles as Record<string, string>) };
    if (socialChange) {
      if (socialChange.handle === null) delete handles[socialChange.platform];
      else handles[socialChange.platform] = socialChange.handle;
    }
    if (primarySocial && !handles[primarySocial]) {
      throw Object.assign(new Error('Save the handle before choosing it as primary'), { statusCode: 409 });
    }
    const selected = primarySocial === undefined ? current.primarySocial : primarySocial;
    return tx.profile.update({
      where, data: { ...data, socialHandles: handles, primarySocial: selected && handles[selected] ? selected : null },
    });
  });
}

export async function updateAvatar(userId: string, buffer: Buffer, mimeType: string) {
  const { url } = await uploadImage(buffer, 'avatars', userId);
  return prisma.profile.update({ where: { id: userId }, data: { avatarUrl: url } });
}

export async function updateBanner(userId: string, buffer: Buffer) {
  const { url } = await uploadImage(buffer, 'banners', userId);
  await prisma.profile.update({ where: { id: userId }, data: { bannerUrl: url } });
  return { bannerUrl: url };
}

async function inboxFilter(tx: Prisma.TransactionClient, userId: string) {
  const profile = await tx.profile.findUnique({ where: { id: userId }, select: { notificationPreferences: true } });
  const prefs = profile?.notificationPreferences as Record<string, unknown> | undefined;
  const muted: NotificationType[] = [];
  if (prefs?.events === false) muted.push('event_published', 'event_reminder');
  if (prefs?.resale === false) muted.push('offer_received', 'offer_accepted', 'offer_rejected');
  if (prefs?.transfers === false) muted.push('ticket_transferred');
  return { userId, dismissedAt: null, ...(muted.length && { type: { notIn: muted } }) };
}

export async function getNotifications(userId: string, page = 1, limit = 20) {
  return prisma.$transaction(async tx => {
    const where = await inboxFilter(tx, userId);
    const rows = await tx.notification.findMany({
      where, skip: (page - 1) * limit, take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const unreadCount = await tx.notification.count({ where: { ...where, readAt: null } });
    return { notifications: rows.slice(0, limit), unreadCount, page, limit, hasMore: rows.length > limit };
  }, { isolationLevel: 'RepeatableRead' });
}

export function updateNotifications(userId: string, action: 'read' | 'dismiss', ids: string[]) {
  return prisma.notification.updateMany({
    where: { userId, id: { in: ids }, dismissedAt: null, ...(action === 'read' && { readAt: null }) },
    data: action === 'read' ? { readAt: new Date() } : { dismissedAt: new Date() },
  });
}

export function markNotificationRead(notificationId: string, userId: string) {
  return updateNotifications(userId, 'read', [notificationId]);
}

export function markAllNotificationsRead(userId: string) {
  return prisma.$transaction(async tx => tx.notification.updateMany({
    where: { ...await inboxFilter(tx, userId), readAt: null },
    data: { readAt: new Date() },
  }));
}

export async function getOrganizerProfile(userId: string) {
  const profile = await prisma.organizerProfile.findUnique({
    where: { id: userId },
    include: { user: { include: { profile: true } } },
  });
  if (!profile) throw Object.assign(new Error('Organizer profile not found'), { statusCode: 404 });
  return profile;
}

export async function updateOrganizerProfile(userId: string, input: {
  businessName?: string;
  paynowMerchantId?: string;
  contactEmail?: string;
  contactPhone?: string;
  tonWalletAddress?: string;
  bankDetails?: Record<string, unknown>;
}) {
  return prisma.organizerProfile.update({ where: { id: userId }, data: input as any });
}

export async function applyForOrganizer(userId: string, businessName: string) {
  const role = await prisma.userRole.findUnique({ where: { userId } });
  if (role?.role === 'organizer' || role?.role === 'admin') {
    throw Object.assign(new Error('Already an organizer'), { statusCode: 409 });
  }

  await prisma.$transaction([
    prisma.userRole.upsert({
      where: { userId },
      create: { userId, role: 'organizer' },
      update: { role: 'organizer' },
    }),
    prisma.organizerProfile.upsert({
      where: { id: userId },
      create: { id: userId, businessName, verificationStatus: 'pending' },
      update: { businessName, verificationStatus: 'pending' },
    }),
  ]);

  return { message: 'Organizer application submitted. Verification is pending.' };
}
