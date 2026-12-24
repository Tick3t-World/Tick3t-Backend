import type { Prisma } from '@prisma/client';

export const latestAcquisition = {
  where: { status: 'completed', completedAt: { not: null } },
  orderBy: { completedAt: 'desc' }, take: 1, select: { completedAt: true },
} satisfies Prisma.TicketTransferFindManyArgs;

type TransferTicket = {
  createdAt: Date;
  event: { settings: Prisma.JsonValue };
  transfersFrom: { completedAt: Date | null }[];
};

export function cooldownHours(settings: Prisma.JsonValue) {
  const hours = settings && typeof settings === 'object' && !Array.isArray(settings)
    ? settings.transferCooldownHours : null;
  return typeof hours === 'number' && Number.isInteger(hours) && hours > 0 ? hours : 0;
}

export function transferUnlock(ticket: TransferTicket) {
  const hours = cooldownHours(ticket.event.settings);
  if (!hours) return null;
  const acquired = ticket.transfersFrom[0]?.completedAt ?? ticket.createdAt;
  return new Date(acquired.getTime() + hours * 3_600_000);
}

export function assertTransferOpen(ticket: TransferTicket) {
  const until = transferUnlock(ticket);
  if (until && until.getTime() > Date.now()) {
    throw Object.assign(new Error('Transfers and resale unlock at ' + until.toISOString()), { statusCode: 409 });
  }
}
