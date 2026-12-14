import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import * as marketplaceService from '../../services/marketplace.service';

export default async function marketplaceRoutes(fastify: FastifyInstance) {
  // GET /marketplace — public browse
  fastify.get('/', { preHandler: optionalAuthenticate }, async (request) => {
    const filters = z.object({
      search: z.string().optional(),
      category: z.enum(['music','sports','arts','tech','food','business','education','charity','other']).optional(),
      priceMin: z.coerce.number().optional(),
      priceMax: z.coerce.number().optional(),
      city: z.string().optional(),
      sortBy: z.enum(['date', 'price_asc', 'price_desc']).default('date'),
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().positive().max(100).default(20),
    }).parse(request.query);
    return marketplaceService.listMarketplace(filters);
  });

  fastify.get('/offers/mine', { preHandler: authenticate }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { offers: await marketplaceService.listMyMarketplaceOffers(request.user!.sub) };
  });

  // GET /marketplace/:listingId — public
  fastify.get('/:listingId', { preHandler: optionalAuthenticate }, async (request) => {
    const { listingId } = request.params as { listingId: string };
    return marketplaceService.getListing(listingId);
  });

  fastify.post('/resale-preview', { preHandler: authenticate }, async request => {
    const { askingPrice } = z.object({ askingPrice: z.number() }).strict().parse(request.body);
    return marketplaceService.previewResale(askingPrice);
  });

  // POST /marketplace/listings — create a listing directly (Tick3t mobile: addMarketplaceListing)
  // Accepts { ticketId, askingPrice, description?, expiresAt? }
  // This is a convenience alias for POST /tickets/:id/list used by the mobile app.
  fastify.post('/listings', { preHandler: authenticate }, async (request, reply) => {
    const input = z.object({
      ticketId: z.string(),
      askingPrice: z.number().positive(),
      description: z.string().max(500).optional(),
      expiresAt: z.string().datetime().optional(),
    }).parse(request.body);
    const { createListing } = await import('../../services/marketplace.service');
    const listing = await createListing(request.user!.sub, input);
    return reply.status(201).send(listing);
  });

  // DELETE /marketplace/:listingId — cancel listing (seller only)
  fastify.delete('/:listingId', { preHandler: authenticate }, async (request, reply) => {
    const { listingId } = request.params as { listingId: string };
    await marketplaceService.cancelListing(listingId, request.user!.sub);
    return reply.status(204).send();
  });

  // POST /marketplace/:listingId/buy — initiate PayNow payment for instant buy at asking price
  // Does NOT transfer ticket immediately — payment must complete first.
  fastify.post('/:listingId/buy', { preHandler: authenticate }, async (request, reply) => {
    const { listingId } = request.params as { listingId: string };
    const { phone } = z.object({ phone: z.string().optional() }).parse(request.body);

    const buyer = await (await import('../../lib/prisma')).default.user.findUnique({
      where: { id: request.user!.sub },
    });
    if (!buyer) return reply.status(401).send({ error: 'User not found' });

    const result = await marketplaceService.initiateResalePurchase({
      listingId,
      buyerId: request.user!.sub,
      buyerEmail: buyer.email,
      buyerPhone: phone,
    });
    return reply.status(201).send(result);
  });

  // POST /marketplace/:listingId/offer — make offer
  fastify.post('/:listingId/offer', { preHandler: authenticate }, async (request, reply) => {
    const { listingId } = request.params as { listingId: string };
    const input = z.object({
      offerAmount: z.number().min(0.01).max(99_999_999.99).refine(amount => Math.round(amount * 100) / 100 === amount),
      note: z.string().max(300).optional(),
    }).parse(request.body);
    const offer = await marketplaceService.makeOffer(listingId, request.user!.sub, input);
    return reply.status(201).send(offer);
  });

  // PATCH /marketplace/:listingId/offers/:offerId — accept or reject (seller only)
  fastify.patch('/:listingId/offers/:offerId', { preHandler: authenticate }, async (request) => {
    const { listingId, offerId } = request.params as { listingId: string; offerId: string };
    const { action } = z.object({ action: z.enum(['accept', 'reject']) }).parse(request.body);

    if (action === 'accept') {
      return marketplaceService.acceptOffer(offerId, request.user!.sub, listingId);
    }
    return marketplaceService.rejectOffer(offerId, request.user!.sub, listingId);
  });

  // POST /marketplace/offers/:offerId/pay — buyer pays after seller accepts their offer
  fastify.post('/offers/:offerId/pay', { preHandler: authenticate }, async (request, reply) => {
    const { offerId } = request.params as { offerId: string };
    const { phone } = z.object({ phone: z.string().optional() }).parse(request.body);

    const buyer = await (await import('../../lib/prisma')).default.user.findUnique({
      where: { id: request.user!.sub },
    });
    if (!buyer) return reply.status(401).send({ error: 'User not found' });

    const result = await marketplaceService.initiateOfferPayment({
      offerId,
      buyerId: request.user!.sub,
      buyerEmail: buyer.email,
      buyerPhone: phone,
    });
    return reply.status(201).send(result);
  });
}
