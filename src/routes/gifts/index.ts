import { beginSmileGiftCheckout, refreshSmileGiftCheckout } from '../../services/smile-gift-checkout.service';
import { smileSandboxReturnUrls } from '../../services/smile-ticket-checkout.service';
import { getSmilePaySandbox } from '../../lib/smilepay';
import { config } from '../../config';
import {prepareGiftCheckoutRecord,getRetailCheckoutStatus,listRetailCheckoutHistory,recoverRetailCheckout,releaseFailedRetailCheckout} from '../../services/gift-checkout-initiation.service';
import {createRetailVoucherToken} from '../../services/retail-voucher-token.service';
import {requestVoucherRedemption,approveVoucherRequest,declineVoucherRequest,listPendingVoucherRequests,getVoucherRequestStatus} from '../../services/retail-voucher-redemption.service';
import {claimPaidRetailVoucher,listRetailVoucherWallet} from '../../services/retail-voucher.service';
import {claimPromotionalRetailVoucher} from '../../services/retail-voucher.service';
import {createRetailGiftToken} from '../../services/retail-gift-token.service';
import {listPendingRetailRedemptions,declineRetailRedemption,getRetailRequestStatus,previewRetailRedemption,requestRetailRedemption,approveRetailRedemption} from '../../services/retail-redemption.service';
import {listGiftMerchants,quoteMultiStoreGift} from '../../services/multi-store-gift.service';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { completeCoveredCheckout, coveredCheckoutKey, getSandboxCoveredCheckout, previewCombinedCheckout } from '../../services/gift-checkout.service';
import { previewVoucher } from '../../services/voucher.service';
import { authenticate } from '../../middleware/authenticate';
import { getGiftWallet, claimGiftCard, listUnclaimedGifts, recoverReceivedGift, prepareGiftQuote, getGiftCatalogue, getVoucherTicketTiers, previewGiftSpend, resendGiftNotification, rescheduleGiftDelivery } from '../../services/gift-card.service';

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
  // Explicit non-production test gate; never enable financial mutations in production here.
  const retailTestEnabled=()=>process.env.NODE_ENV==='test'&&process.env.RETAIL_REDEMPTION_TEST_ENABLED==='true';
  app.post('/retail/request',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{
    if(!retailTestEnabled())return reply.code(503).send({error:'Retail payments unavailable'});
    return reply.code(201).send(await requestRetailRedemption(request.user!.sub,request.body));
  });
  app.post('/retail/:id/approve',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{
    if(!retailTestEnabled())return reply.code(503).send({error:'Retail payments unavailable'});
    const {id}=z.object({id:z.string().min(1).max(128)}).strict().parse(request.params);
    return approveRetailRedemption(request.user!.sub,id);
  });
  app.get('/retail/pending',async request=>({requests:await listPendingRetailRedemptions(request.user!.sub),approvalAvailable:retailTestEnabled()}));
  app.post('/retail/:id/decline',async request=>declineRetailRedemption(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  app.get('/retail/:id/status',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>getRetailRequestStatus(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  app.post('/retail-vouchers/:productId/claim',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>claimPromotionalRetailVoucher(request.user!.sub,z.object({productId:z.string().min(1).max(128)}).strict().parse(request.params).productId));
  const voucherIdParams=z.object({id:z.string().min(1).max(128)}).strict();
  app.get('/retail-vouchers/requests/pending',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>({requests:await listPendingVoucherRequests(request.user!.sub),approvalAvailable:retailTestEnabled()}));
  app.get('/retail-vouchers/requests/:id/status',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>getVoucherRequestStatus(request.user!.sub,voucherIdParams.parse(request.params).id));
  app.post('/retail-vouchers/presentation',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>createRetailVoucherToken(request.user!.sub,z.object({voucherId:z.string().min(1).max(128)}).strict().parse(request.body).voucherId));
  app.post('/retail-vouchers/request',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{
    if(!retailTestEnabled())return reply.code(503).send({error:'Retail redemption unavailable'});
    return reply.code(201).send(await requestVoucherRedemption(request.user!.sub,request.body));
  });
  app.post('/retail-vouchers/requests/:id/approve',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async (request,reply)=>{
    if(!retailTestEnabled())return reply.code(503).send({error:'Retail redemption unavailable'});
    return approveVoucherRequest(request.user!.sub,voucherIdParams.parse(request.params).id);
  });
  app.post('/retail-vouchers/requests/:id/decline',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>declineVoucherRequest(request.user!.sub,voucherIdParams.parse(request.params).id));
  app.get('/retail-vouchers/wallet',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>listRetailVoucherWallet(request.user!.sub));
  app.post('/retail-vouchers/received/:id/claim',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>claimPaidRetailVoucher(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  app.post('/retail-checkout/release-failed',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>releaseFailedRetailCheckout(request.user!.sub,z.object({key:z.string().min(16).max(128)}).strict().parse(request.body).key));
  app.post('/retail-checkout/recover',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>recoverRetailCheckout(request.user!.sub,z.object({key:z.string().min(16).max(128)}).strict().parse(request.body).key));
  app.get('/retail-checkout/history',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>listRetailCheckoutHistory(request.user!.sub,z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(request.query).page));
  app.get('/retail-checkout/:id/status',{config:{rateLimit:{max:30,timeWindow:'1 minute'}}},async request=>getRetailCheckoutStatus(request.user!.sub,z.object({id:z.string().min(1).max(128)}).strict().parse(request.params).id));
  const giftTestEnabled = () => process.env.NODE_ENV === 'test' && process.env.GIFT_FUNDING_TEST_ENABLED === 'true' &&
    process.env.GIFT_PAYNOW_TEST_CURRENCY === 'USD';
  const sandboxConfig = () => {
    const gateway = getSmilePaySandbox();
    const urls = smileSandboxReturnUrls(config.frontendUrl, config.apiBaseUrl);
    return gateway && urls ? { gateway, urls } : null;
  };
  app.get('/retail-checkout/availability', async () => {
    const checkoutAvailable = sandboxConfig() !== null;
    return { preparationAvailable: checkoutAvailable || giftTestEnabled(), checkoutAvailable };
  });
  app.post('/retail-checkout/prepare', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const sandbox = sandboxConfig();
    if (!sandbox && !giftTestEnabled()) return reply.code(503).send({ error: 'Gift funding unavailable' });
    const input = z.object({
      kind: z.enum(['multi_store', 'branded', 'paid_voucher', 'tick3t']),
      key: z.string().min(16).max(128), purchase: z.unknown(),
    }).strict().parse(request.body);
    if (!sandbox && input.kind === 'tick3t') return reply.code(503).send({ error: 'Gift funding unavailable' });
    if (sandbox) return beginSmileGiftCheckout(request.user!.sub, { ...input, purchase: input.purchase }, sandbox.gateway, sandbox.urls);
    const record = await prepareGiftCheckoutRecord(request.user!.sub, input.purchase, input.key, input.kind);
    return { paymentId: record.paymentId, amountMinor: record.amountMinor, currency: record.currency, reused: record.reused, checkoutAvailable: false };
  });
  app.post('/retail-checkout/:id/check', { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request, reply) => {
    const sandbox = sandboxConfig();
    if (!sandbox) return reply.code(503).send({ error: 'Sandbox gift checkout is unavailable' });
    const { id } = z.object({ id: z.string().min(1).max(128) }).parse(request.params);
    const checkout = await refreshSmileGiftCheckout({ id, userId: request.user!.sub }, sandbox.gateway);
    if (!checkout) return reply.code(404).send({ error: 'Checkout unavailable' });
    return checkout;
  });
  app.get('/retail-merchants', async request=>listGiftMerchants(request.query));
  app.post('/multi-store/quote',{config:{rateLimit:{max:10,timeWindow:'1 minute'}}},async request=>quoteMultiStoreGift(request.body));
  app.post('/vouchers/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => previewVoucher(request.user!.sub, request.body));
  app.get('/catalogue/:eventId/tiers', async request => getVoucherTicketTiers(z.object({ eventId: z.string().min(1).max(128) }).parse(request.params).eventId));
  app.get('/catalogue', async () => ({
    ...await getGiftCatalogue(), restrictedPurchasesAvailable: sandboxConfig() !== null,
  }));
  app.post('/checkout/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => {
    const quote = await previewCombinedCheckout(request.user!.sub, request.body);
    const checkoutAvailable = sandboxConfig() !== null && quote.currency === 'USD' &&
      quote.subtotalMinor <= 9_999_999_999 && (quote.discountMinor > 0 || quote.giftAppliedMinor > 0);
    return { ...quote, checkoutAvailable, previewOnly: !checkoutAvailable };
  });
  app.post('/checkout/redeem', { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!sandboxConfig()) return reply.code(503).send({ error: 'Sandbox redemption is unavailable' });
    return completeCoveredCheckout(request.user!.sub, request.body, { sandbox: true });
  });
  app.get('/checkout/:key/status', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async request => {
    const { key } = z.object({ key: coveredCheckoutKey }).parse(request.params);
    return { checkout: await getSandboxCoveredCheckout(request.user!.sub, key) };
  });
  app.post('/spend/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => previewGiftSpend(request.user!.sub, request.body));
  app.post('/quote', async request => {
    const quote = await prepareGiftQuote(request.body);
    if (!sandboxConfig()) return quote;
    return { ...quote, paymentAvailable: true, finalChargeMinor: quote.giftValueMinor, scheduledDeliveryAvailable: true };
  });
  app.post('/notify', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } }, async request => {
    const { giftId } = z.object({ giftId: z.string().min(1).max(128) }).strict().parse(request.body);
    return resendGiftNotification(request.user!.sub, giftId);
  });
  app.post('/delivery/reschedule', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async request => {
    const { giftId, deliveryAt } = z.object({ giftId: z.string().min(1).max(128), deliveryAt: z.string().datetime() }).strict().parse(request.body);
    return rescheduleGiftDelivery(request.user!.sub, giftId, { deliveryAt });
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
