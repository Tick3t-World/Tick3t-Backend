import prisma from '../lib/prisma';
import { dispatchEmail } from '../lib/queue';
import { getPlatformRevenueSummary } from './payout.service';

export async function listUsers(page = 1, limit = 50, search?: string) {
  const skip = (page - 1) * Math.min(limit, 100);
  const where: any = search
    ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { profile: { displayName: { contains: search, mode: 'insensitive' } } }] }
    : {};

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: Math.min(limit, 100),
      orderBy: { createdAt: 'desc' },
      include: { profile: true, role: true },
    }),
    prisma.user.count({ where }),
  ]);

  return { users, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function updateUserRole(targetUserId: string, newRole: 'user' | 'organizer' | 'admin') {
  await prisma.userRole.upsert({
    where: { userId: targetUserId },
    create: { userId: targetUserId, role: newRole },
    update: { role: newRole },
  });

  if (newRole === 'organizer') {
    await prisma.organizerProfile.upsert({
      where: { id: targetUserId },
      create: { id: targetUserId },
      update: {},
    });
  }
}

export async function getPendingOrganizers() {
  return prisma.organizerProfile.findMany({
    where: { verificationStatus: 'pending' },
    include: { user: { include: { profile: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function verifyOrganizer(organizerId: string, status: 'verified' | 'rejected', adminId: string) {
  const profile = await prisma.organizerProfile.update({
    where: { id: organizerId },
    data: {
      verificationStatus: status,
      verifiedAt: status === 'verified' ? new Date() : null,
    },
    include: { user: { include: { profile: true } } },
  });

  const tpl = status === 'verified'
    ? { subject: '🎉 You are now a verified Tick3t organizer!', html: `<h2>Congratulations!</h2><p>Your organizer account has been verified. You can now create and publish events.</p>` }
    : { subject: 'Tick3t organizer application update', html: `<p>Your organizer application was not approved. Please contact support for more information.</p>` };

  dispatchEmail({ to: profile.user.email, ...tpl }).catch(() => {});

  return profile;
}

export async function getPlatformStats() {
  const thisMonth = new Date();
  thisMonth.setDate(1);
  thisMonth.setHours(0, 0, 0, 0);

  const [users, events, tickets, payments, activeEvents, newUsersThisMonth, revenue] = await Promise.all([
    prisma.user.count(),
    prisma.event.count(),
    prisma.ticket.count(),
    prisma.payment.aggregate({ where: { status: 'completed' }, _sum: { amount: true }, _count: true }),
    prisma.event.count({ where: { status: 'published' } }),
    prisma.user.count({ where: { createdAt: { gte: thisMonth } } }),
    getPlatformRevenueSummary(),
  ]);

  return {
    totalUsers: users,
    newUsersThisMonth,
    totalEvents: events,
    activeEvents,
    totalTicketsSold: tickets,
    totalRevenue: Number(payments._sum.amount ?? 0),
    totalPayments: payments._count,
    revenue,
  };
}
