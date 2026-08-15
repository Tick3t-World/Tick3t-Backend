import { FastifyRequest, FastifyReply } from 'fastify';

export function requireRole(...roles: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Authentication required' });
    }
    if (!roles.includes(request.user.role)) {
      return reply.status(403).send({ error: `Requires role: ${roles.join(' or ')}` });
    }
  };
}

export function requireOrganizer(request: FastifyRequest, reply: FastifyReply) {
  return requireRole('organizer', 'admin')(request, reply);
}

export function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  return requireRole('admin')(request, reply);
}
