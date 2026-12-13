import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/authenticate';

const fields = { id: true, topic: true, body: true, fromStaff: true, createdAt: true } as const;
const message = z.object({
  clientKey: z.string().regex(/^[a-zA-Z0-9_-]{16,100}$/),
  topic: z.enum(['help', 'bug']),
  body: z.string().trim().min(1).max(2000),
}).strict();
const before = z.object({ before: z.coerce.number().int().positive().max(2147483647).optional() });
const staffIds = () => (process.env.SUPPORT_STAFF_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean);

async function staffAccess(request: FastifyRequest) {
  const userId = request.user!.sub;
  if (request.user!.role !== 'admin' || !staffIds().includes(userId) ||
      !(await prisma.userRole.count({ where: { userId, role: 'admin' } }))) {
    throw Object.assign(new Error('Support access denied'), { statusCode: 403 });
  }
}

async function available() {
  const ids = staffIds();
  return !!ids.length && !!(await prisma.userRole.count({ where: { role: 'admin', userId: { in: ids } } }));
}

async function history(userId: string, query: unknown) {
  const cursor = before.parse(query).before;
  const rows = await prisma.supportMessage.findMany({
    where: { userId, ...(cursor && { id: { lt: cursor } }) },
    select: fields, orderBy: { id: 'desc' }, take: 51,
  });
  return { messages: rows.slice(0, 50).reverse(), older: rows.length > 50 ? rows[49].id : null };
}

async function send(userId: string, authorId: string, fromStaff: boolean, input: unknown) {
  const { clientKey, topic, body } = message.parse(input);
  if (fromStaff) {
    if (authorId === userId || !await prisma.supportMessage.findFirst({ where: { userId }, select: { id: true } })) {
      throw Object.assign(new Error('Conversation unavailable'), { statusCode: 404 });
    }
  } else if (!await available()) {
    throw Object.assign(new Error('Support messaging is unavailable'), { statusCode: 503 });
  }
  // No overwrite on a retried request, even if the original response was lost.
  const row = await prisma.supportMessage.upsert({
    where: { authorId_clientKey: { authorId, clientKey } },
    update: { clientKey }, create: { authorId, userId, clientKey, fromStaff, topic, body },
    select: { ...fields, userId: true },
  });
  if (row.userId !== userId || row.topic !== topic || row.body !== body || row.fromStaff !== fromStaff) {
    throw Object.assign(new Error('Message key already used'), { statusCode: 409 });
  }
  return { id: row.id };
}

export default async function supportRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'private, no-store'); });
  const limits = { rateLimit: { max: 20, timeWindow: '1 minute' } };
  app.get('/me', async request => {
    const email = z.string().email().safeParse(process.env.SUPPORT_EMAIL);
    return { ...await history(request.user!.sub, request.query), available: await available(),
      email: email.success ? email.data : null };
  });
  app.post('/me', { config: limits }, request => send(request.user!.sub, request.user!.sub, false, request.body));
  app.get('/inbox', { preHandler: staffAccess }, async request => {
    const { page } = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).parse(request.query);
    const latest = await prisma.supportMessage.groupBy({
      by: ['userId'], _max: { id: true }, orderBy: { _max: { id: 'desc' } }, skip: (page - 1) * 25, take: 26,
    });
    const threads = await prisma.supportMessage.findMany({
      where: { id: { in: latest.slice(0, 25).map(row => row._max.id!) } },
      select: { userId: true, topic: true, fromStaff: true, createdAt: true }, orderBy: { id: 'desc' },
    });
    return { threads, more: latest.length > 25 };
  });
  app.get<{ Params: { userId: string } }>('/inbox/:userId', { preHandler: staffAccess },
    request => history(request.params.userId, request.query));
  app.post<{ Params: { userId: string } }>('/inbox/:userId', { preHandler: staffAccess, config: limits },
    request => send(request.params.userId, request.user!.sub, true, request.body));
}
