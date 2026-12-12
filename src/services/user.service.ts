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
}) {
  return prisma.profile.update({
    where: { id: userId },
    data: input,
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

export async function getNotifications(userId: string, page = 1, limit = 20) {
  const skip = (page - 1) * limit;
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { notifications, unreadCount, page, limit };
}

export async function markNotificationRead(notificationId: string, userId: string) {
  return prisma.notification.updateMany({
    where: { id: notificationId, userId },
    data: { readAt: new Date() },
  });
}

export async function markAllNotificationsRead(userId: string) {
  return prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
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

  return { message: 'Organizer application submitted. You will be notified once verified.' };
}
