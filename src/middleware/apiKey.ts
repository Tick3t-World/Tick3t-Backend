import { FastifyRequest, FastifyReply } from 'fastify';
import { createHash } from 'crypto';
import prisma from '../lib/prisma';

declare module 'fastify' {
  interface FastifyRequest {
    apiKeyUser?: { userId: string; scopes: string[] };
  }
}

export async function authenticateApiKey(request: FastifyRequest, reply: FastifyReply) {
  const key = request.headers['x-api-key'] as string;
  if (!key) return reply.status(401).send({ error: 'API key required' });

  const keyHash = createHash('sha256').update(key).digest('hex');
  const apiKey = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: { include: { role: true } } },
  });

  if (!apiKey || !apiKey.isActive) {
    return reply.status(401).send({ error: 'Invalid API key' });
  }

  // Update last used
  await prisma.apiKey.update({
    where: { id: apiKey.id },
    data: { lastUsedAt: new Date() },
  });

  request.apiKeyUser = {
    userId: apiKey.userId,
    scopes: (apiKey.scopesJson as string[]) ?? [],
  };
}
