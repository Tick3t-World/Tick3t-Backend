import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { verifyNftOwnership, getWalletBalance } from '../../lib/ton';

export default async function tonRoutes(fastify: FastifyInstance) {
  // GET /ton/metadata/:ticketId — public NFT metadata endpoint
  fastify.get('/metadata/:ticketId', async (request, reply) => {
    const { ticketId } = request.params as { ticketId: string };
    const { getTicketNftMetadata } = await import('../../services/ticket.service');
    try {
      const metadata = await getTicketNftMetadata(ticketId);
      return reply.header('Cache-Control', 'public, max-age=300').send(metadata);
    } catch {
      return reply.status(404).send({ error: 'Not found' });
    }
  });

  // GET /ton/verify/:nftAddress — verify NFT ownership
  fastify.get('/verify/:nftAddress', { preHandler: authenticate }, async (request) => {
    const { nftAddress } = request.params as { nftAddress: string };
    const { walletAddress } = z.object({ walletAddress: z.string() }).parse(request.query);
    return verifyNftOwnership({ nftAddress, expectedOwner: walletAddress });
  });

  // GET /ton/balance — get wallet balance
  fastify.get('/balance', { preHandler: authenticate }, async (request) => {
    const { address } = z.object({ address: z.string() }).parse(request.query);
    const balance = await getWalletBalance(address);
    return { address, balance, unit: 'nanoton' };
  });

  // NOTE: NFT address updates are written directly to the database by the BullMQ TON worker,
  // not via an HTTP endpoint, to avoid any authentication bypass surface.
}
