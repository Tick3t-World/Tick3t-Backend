import {getRetailPayoutBalance,requestRetailPayout,listMerchantRetailPayouts} from '../../services/merchant-retail-payout.service';
import {configureRetailCampaign} from '../../services/retail-voucher.service';
import { getMerchantSettlementSummary } from '../../services/merchant-settlement.service';
import { listRetailGiftProducts } from '../../services/merchant-catalogue.service';
import { uploadMerchantArtwork, listMerchantArtwork } from '../../services/merchant-artwork.service';
import { createMerchantProduct, listMerchantProducts, changeMerchantProductStatus, editMerchantProduct, duplicateMerchantProduct } from '../../services/merchant-products.service';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { registerMerchant, listMyMerchants, listMerchantBranches, createMerchantBranch, inviteMerchantStaff, acceptMerchantInvitation, revokeMerchantInvitation, revokeMerchantStaff, listMerchantStaff, listRetailStaffOutlets } from '../../services/merchant.service';

const params = z.object({ merchantId: z.string().min(1).max(128) }).strict();
export default async function merchantRoutes(app: FastifyInstance) {
 app.addHook('preHandler', async (request,reply)=>{if(request.routeOptions.url==='/merchants/catalogue'&&request.method==='GET')return;await authenticate(request,reply);});
 app.get('/catalogue', {config:{rateLimit:{max:60,timeWindow:'1 minute'}}}, async request=>listRetailGiftProducts(request.query));
 app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('Cache-Control', 'private, no-store');
  return payload;
 });
 const id = z.string().min(1).max(128);
 app.post('/invitations/accept', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => {
  const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(request.body);
  return acceptMerchantInvitation(request.user!.sub, token);
 });
 app.post('/:merchantId/invitations', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
  const invitation = await inviteMerchantStaff(request.user!.sub, params.parse(request.params).merchantId, request.body);
  return reply.code(201).send(invitation);
 });
 app.post('/:merchantId/invitations/:inviteId/revoke', async request => {
  const { merchantId, inviteId } = z.object({ merchantId: id, inviteId: id }).strict().parse(request.params);
  return revokeMerchantInvitation(request.user!.sub, merchantId, inviteId);
 });
 app.post('/:merchantId/staff/:memberId/revoke', async request => {
  const { merchantId, memberId } = z.object({ merchantId: id, memberId: id }).strict().parse(request.params);
  return revokeMerchantStaff(request.user!.sub, merchantId, memberId);
 });
 app.get('/:merchantId/staff', async request => listMerchantStaff(request.user!.sub, params.parse(request.params).merchantId));
 app.get('/:merchantId/artwork',async request=>({artwork:await listMerchantArtwork(request.user!.sub,params.parse(request.params).merchantId)}));
 app.post('/:merchantId/artwork',{config:{rateLimit:{max:10,timeWindow:'1 hour'}}},async (request,reply)=>{
  const {merchantId}=params.parse(request.params);
  const file=await request.file({limits:{fileSize:2*1024*1024,files:1,parts:1}});
  if(!file)return reply.code(400).send({error:'Image required'});
  const bytes=await file.toBuffer();
  if(file.file.truncated)return reply.code(413).send({error:'Image exceeds 2 MB'});
  return reply.code(201).send(await uploadMerchantArtwork(request.user!.sub,merchantId,bytes));
 });
 app.get('/:merchantId/settlements/balance',async request=>getRetailPayoutBalance(request.user!.sub,params.parse(request.params).merchantId));
 app.get('/:merchantId/settlements/payouts',async request=>listMerchantRetailPayouts(request.user!.sub,params.parse(request.params).merchantId,request.query));
 app.post('/:merchantId/settlements/payouts',{config:{rateLimit:{max:5,timeWindow:'1 minute'}}},async request=>requestRetailPayout(request.user!.sub,params.parse(request.params).merchantId,request.body));
 app.get('/:merchantId/settlements/summary',async request=>getMerchantSettlementSummary(request.user!.sub,params.parse(request.params).merchantId));
 app.post('/:merchantId/products/:productId/campaign',{config:{rateLimit:{max:20,timeWindow:'1 minute'}}},async request=>{const {merchantId,productId}=z.object({merchantId:id,productId:id}).strict().parse(request.params);return configureRetailCampaign(request.user!.sub,merchantId,productId,request.body);});
 const productParams=z.object({merchantId:id,productId:id}).strict();
 app.get('/:merchantId/products',async request=>({products:await listMerchantProducts(request.user!.sub,params.parse(request.params).merchantId)}));
 app.post('/:merchantId/products',{config:{rateLimit:{max:30,timeWindow:'1 hour'}}},async (request,reply)=>reply.code(201).send(await createMerchantProduct(request.user!.sub,params.parse(request.params).merchantId,request.body)));
 app.patch('/:merchantId/products/:productId',async request=>{const {merchantId,productId}=productParams.parse(request.params);return editMerchantProduct(request.user!.sub,merchantId,productId,request.body);});
 app.post('/:merchantId/products/:productId/duplicate',{config:{rateLimit:{max:30,timeWindow:'1 hour'}}},async (request,reply)=>{const {merchantId,productId}=productParams.parse(request.params);return reply.code(201).send(await duplicateMerchantProduct(request.user!.sub,merchantId,productId));});
 app.post('/:merchantId/products/:productId/status',async request=>{const {merchantId,productId}=productParams.parse(request.params);return changeMerchantProductStatus(request.user!.sub,merchantId,productId,request.body);});
 app.get('/retail-outlets', async request=>({outlets:await listRetailStaffOutlets(request.user!.sub),redemptionAvailable:process.env.NODE_ENV==='test'&&process.env.RETAIL_REDEMPTION_TEST_ENABLED==='true'}));
 app.get('/me', async request => ({ memberships: await listMyMerchants(request.user!.sub) }));
 app.post('/', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } }, async (request, reply) => {
  const merchant = await registerMerchant(request.user!.sub, request.body);
  return reply.code(201).send(merchant);
 });
 app.get('/:merchantId/branches', async request => ({ branches: await listMerchantBranches(request.user!.sub, params.parse(request.params).merchantId) }));
 app.post('/:merchantId/branches', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
  const branch = await createMerchantBranch(request.user!.sub, params.parse(request.params).merchantId, request.body);
  return reply.code(201).send(branch);
 });
}
