import {createRetailGiftToken} from '../../services/retail-gift-token.service';
import {listPendingRetailRedemptions,declineRetailRedemption,getRetailRequestStatus,previewRetailRedemption} from '../../services/retail-redemption.service';
import {listGiftMerchants,quoteMultiStoreGift} from '../../services/multi-store-gift.service';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { previewCombinedCheckout } from '../../services/gift-checkout.service';
import { previewVoucher } from '../../services/voucher.service';
import { authenticate } from '../../middleware/authenticate';
import { getGiftWallet, claimGiftCard, listUnclaimedGifts, recoverReceivedGift, prepareGiftQuote, getGiftCatalogue, getVoucherTicketTiers, previewGiftSpend, resendGiftNotification } from '../../services/gift-card.service';

export default async function giftRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'private, no-store');
    return payload;
  });
  app.post('/retail/preview',{config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async request=>previewRetailRedemption(request.user!.sub,request.body));
  app.post('/retail/presentation',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>{
    const {giftId}=z.object({giftId:z.string().min(1).max(128)}).strict().parse(request.body);
    return {...await createRetailGiftToken(request.user!.sub,giftId),paymentAvailable:false};
  });
  app.get('/retail/pending',async request=>({requests:await listPendingRetailRedemptions(request.user!.sub),approvalAvailable:false}));
  app.post('/retail/:id/decline',async request=>declineRetailRedemption(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  app.get('/retail/:id/status',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>getRetailRequestStatus(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  app.get('/retail-merchants', async request=>listGiftMerchants(request.query));
  app.post('/multi-store/quote',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>quoteMultiStoreGift(request.body));
  app.post('/vouchers/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => previewVoucher(request.user!.sub, request.body));
  app.get('/catalogue/:eventId/tiers', async request => getVoucherTicketTiers(z.object({ eventId: z.string().min(1).max(128) }).parse(request.params).eventId));
  app.get('/catalogue', async () => getGiftCatalogue());
  app.post('/checkout/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => previewCombinedCheckout(request.user!.sub, request.body));
  app.post('/spend/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => previewGiftSpend(request.user!.sub, request.body));
  app.post('/quote', async request => prepareGiftQuote(request.body));
  app.post('/notify', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } }, async request => {
    const { giftId } = z.object({ giftId: z.string().min(1).max(128) }).strict().parse(request.body);
    return resendGiftNotification(request.user!.sub, giftId);
  });
  app.get('/wallet', async request => getGiftWallet(request.user!.sub));
  app.get('/unclaimed', async request => ({ gifts: await listUnclaimedGifts(request.user!.sub) }));
  app.post('/recover', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async request => {
    const { giftId } = z.object({ giftId: z.string().min(1).max(128) }).strict().parse(request.body);
    return recoverReceivedGift(request.user!.sub, giftId);
  });
  app.post('/claim', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async request => {
    const { code } = z.object({ code: z.string().trim().min(16).max(128) }).strict().parse(request.body);
    return claimGiftCard(request.user!.sub, code);
  });
}
