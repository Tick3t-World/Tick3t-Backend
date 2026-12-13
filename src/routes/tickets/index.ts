import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { appleWalletAvailable, createAppleWalletLink } from '../../services/apple-wallet.service';
import { googleWalletAvailable, createGoogleWalletLink } from '../../services/google-wallet.service';
import * as ticketService from '../../services/ticket.service';

export default async function ticketRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', authenticate);

  // GET /tickets/vault — user's ticket collection
  fastify.get('/vault', async (request) => {
    const filters = z.object({
      category: z.string().optional(),
      status: z.string().optional(),
      search: z.string().optional(),
      page: z.coerce.number().default(1),
      limit: z.coerce.number().default(20),
    }).parse(request.query);
    return ticketService.getUserVault(request.user!.sub, filters);
  });

  // GET /tickets/:id/qr — get QR code for ticket
  fastify.get('/:id/qr', async (request, reply) => {
    const { id } = request.params as { id: string };
    reply.header('Cache-Control', 'private, no-store');
    return { ...await ticketService.getTicketQr(id, request.user!.sub), appleWalletAvailable: appleWalletAvailable(), googleWalletAvailable: googleWalletAvailable() };
  });

  fastify.post('/:id/wallet/apple', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(128) }).parse(request.params);
    reply.header('Cache-Control', 'private, no-store');
    return createAppleWalletLink(id, request.user!.sub);
  });

  fastify.post('/:id/wallet/google', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(128) }).parse(request.params);
    reply.header('Cache-Control', 'private, no-store');
    return createGoogleWalletLink(id, request.user!.sub);
  });

  // POST /tickets/:id/list — list on marketplace
  fastify.post('/:id/list', async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = z.object({
      askingPrice: z.number().positive(),
      description: z.string().max(500).optional(),
      expiresAt: z.string().datetime().optional(),
    }).parse(request.body);

    const { createListing } = await import('../../services/marketplace.service');
    const listing = await createListing(request.user!.sub, { ticketId: id, ...input });
    return reply.status(201).send(listing);
  });

  // POST /tickets/:id/transfer — gift transfer
  fastify.post('/:id/transfer', async (request) => {
    const { id } = request.params as { id: string };
    const { toEmail } = z.object({ toEmail: z.string().email() }).parse(request.body);
    return ticketService.transferTicket(id, request.user!.sub, toEmail);
  });

  // GET /ton/metadata/:id — NFT metadata (no auth — public for TON)
  fastify.get('/nft-metadata/:id', { preHandler: [] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      const metadata = await ticketService.getTicketNftMetadata(id);
      return reply.header('Cache-Control', 'public, max-age=300').send(metadata);
    } catch {
      return reply.status(404).send({ error: 'Not found' });
    }
  });
}
