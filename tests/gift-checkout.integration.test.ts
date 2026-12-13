import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { buildApp } from '../src/app';
import { config } from '../src/config';
import { signAccessToken } from '../src/services/auth.service';
import { completeCoveredCheckout } from '../src/services/gift-checkout.service';

test('covered checkout issues tickets once and records gift, voucher and settlement atomically', async () => {
 const suffix=randomUUID(); const users:string[]=[]; let eventId:string|undefined;
 let giftId:string|undefined;let voucherId:string|undefined;let fullVoucherId:string|undefined;
 const savedEnv = Object.fromEntries(['SMILEPAY_SANDBOX_ENABLED', 'SMILEPAY_API_KEY', 'SMILEPAY_API_SECRET', 'NODE_ENV'].map(key => [key, process.env[key]]));
 const { frontendUrl, apiBaseUrl } = config;
 const app = await buildApp();
 try {
  const org=await prisma.user.create({data:{email:'org-'+suffix+'@example.test',organizerProfile:{create:{businessName:'Test organizer',contactEmail:'org-'+suffix+'@example.test'}}}});users.push(org.id);
  const buyer=await prisma.user.create({data:{email:'buyer-'+suffix+'@example.test',emailVerifiedAt:new Date()}});users.push(buyer.id);
  const event=await prisma.event.create({data:{organizerId:org.id,title:'Gift checkout test',startsAt:new Date(Date.now()+3600000),totalCapacity:10,eventCode:suffix.slice(0,6).toUpperCase(),status:'published'}});eventId=event.id;
  const tier=await prisma.ticketTier.create({data:{eventId:event.id,name:'General',price:50,currency:'USD',totalSupply:10,remainingSupply:10}});
  const funding=await prisma.payment.create({data:{userId:buyer.id,amount:100,currency:'USD',paymentMethod:'free',status:'completed'}});
  const gift=await prisma.giftCard.create({data:{paymentId:funding.id,purchaserId:buyer.id,ownerId:buyer.id,recipientEmail:buyer.email,codeHash:createHash('sha256').update(randomUUID()).digest('hex'),currency:'USD',originalMinor:10000,balanceMinor:10000,scope:'universal',design:'Signature'}});giftId=gift.id;
  const code=randomUUID();
  const voucher=await prisma.promotionalVoucher.create({data:{codeHash:createHash('sha256').update(code).digest('hex'),currency:'USD',fixedMinor:1000,startsAt:new Date(Date.now()-60000),expiresAt:new Date(Date.now()+1800000),maxUses:1,organizerId:org.id,eventId:event.id}});voucherId=voucher.id;
  const input={eventId:event.id,ticketTierId:tier.id,quantity:1,giftId:gift.id,voucherCode:code,requestKey:randomUUID()};
  // Insufficient gift funds must roll back voucher consumption and payment creation.
  await prisma.giftCard.update({where:{id:gift.id},data:{balanceMinor:100}});
  await assert.rejects(completeCoveredCheckout(buyer.id,input));
  assert.equal(await prisma.ticket.count({where:{eventId:event.id}}),0);
  assert.equal((await prisma.promotionalVoucher.findUniqueOrThrow({where:{id:voucher.id}})).uses,0);
  assert.equal(await prisma.voucherRedemption.count({where:{voucherId:voucher.id}}),0);
  assert.equal(await prisma.payment.count({where:{userId:buyer.id,eventId:event.id}}),0);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,100);
  await prisma.giftCard.update({where:{id:gift.id},data:{balanceMinor:10000}});
  const first=await completeCoveredCheckout(buyer.id,input);
  const second=await completeCoveredCheckout(buyer.id,input);
  assert.deepEqual(first,second);
  await assert.rejects(completeCoveredCheckout(buyer.id,{...input,quantity:2}));
  assert.equal(await prisma.ticket.count({where:{eventId:event.id}}),1);
  assert.equal((await prisma.ticketTier.findUniqueOrThrow({where:{id:tier.id}})).remainingSupply,9);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,6000);
  assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:gift.id,kind:'spend'}}),1);
  assert.equal(await prisma.voucherRedemption.count({where:{voucherId:voucher.id}}),1);
  const payment=await prisma.payment.findUniqueOrThrow({where:{id:first.paymentId}});
  assert.equal(payment.status,'completed');assert.equal(Number(payment.amount),0);
  assert.equal(Number(payment.recipientAmount),38);assert.equal(Number(payment.platformFeeAmount),2);assert.equal(payment.recipientId,org.id);
  const headers = (user: typeof buyer) => ({ authorization: 'Bearer ' + signAccessToken({ sub: user.id, email: user.email, role: 'user' }) });
  const post = (path: string, payload: object) => app.inject({ method: 'POST', url: '/gifts/checkout/' + path, headers: headers(buyer), payload });
  const selection = { eventId: event.id, ticketTierId: tier.id, giftId: gift.id, quantity: 1 };
  const expected = { subtotalMinor: 5000, discountMinor: 0, giftAppliedMinor: 5000 };
  const redemption = { ...selection, expected, requestKey: randomUUID() };
  process.env.SMILEPAY_SANDBOX_ENABLED = 'false';
  assert.equal((await post('preview', selection)).json().checkoutAvailable, false);
  assert.equal((await post('redeem', redemption)).statusCode, 503);

  Object.assign(process.env, { SMILEPAY_SANDBOX_ENABLED: 'true', SMILEPAY_API_KEY: 'test-key', SMILEPAY_API_SECRET: 'test-secret' });
  Object.assign(config, { frontendUrl: 'https://web.example.test', apiBaseUrl: 'https://api.example.test' });
  const preview = await post('preview', selection);
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().checkoutAvailable, true);
  assert.equal(preview.json().giftAppliedMinor, expected.giftAppliedMinor);
  process.env.NODE_ENV = 'production';
  assert.equal((await post('redeem', redemption)).statusCode, 503);
  process.env.NODE_ENV = savedEnv.NODE_ENV ?? 'test';
  assert.equal((await post('redeem', { ...selection, requestKey: randomUUID() })).statusCode, 400);
  assert.equal((await post('redeem', { ...redemption, expected: { ...expected, giftAppliedMinor: 4999 } })).statusCode, 409);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({ where: { id: gift.id } })).balanceMinor, 6000);

  const responses = await Promise.all([post('redeem', redemption), post('redeem', redemption)]);
  assert.deepEqual(responses.map(item => item.statusCode), [200, 200]);
  assert.deepEqual(responses[0].json(), responses[1].json());
  const sandboxPayment = await prisma.payment.findUniqueOrThrow({ where: { id: responses[0].json().paymentId } });
  assert.equal(sandboxPayment.recipientId, null);
  assert.equal(sandboxPayment.recipientAmount, null);
  assert.equal(sandboxPayment.platformFeeAmount, null);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({ where: { id: gift.id } })).balanceMinor, 1000);
  const statusUrl = '/gifts/checkout/' + redemption.requestKey + '/status';
  assert.deepEqual((await app.inject({ url: statusUrl, headers: headers(buyer) })).json(), { checkout: responses[0].json() });
  assert.deepEqual((await app.inject({ url: statusUrl, headers: headers(org) })).json(), { checkout: null });

  await prisma.event.update({ where: { id: event.id }, data: { settings: { purchaseLimitPerAccount: 2 } } });
  const fullCode = randomUUID();
  const fullVoucher = await prisma.promotionalVoucher.create({ data: {
    codeHash: createHash('sha256').update(fullCode).digest('hex'), currency: 'USD', percentageBps: 10000,
    startsAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 1_800_000), maxUses: 1, eventId: event.id, organizerId: org.id,
  } });
  fullVoucherId = fullVoucher.id;
  const voucherOnly = { eventId: event.id, ticketTierId: tier.id, quantity: 1, voucherCode: fullCode };
  const voucherInput = { ...voucherOnly, expected: { subtotalMinor: 5000, discountMinor: 5000, giftAppliedMinor: 0 }, requestKey: randomUUID() };
  assert.equal((await post('redeem', voucherInput)).statusCode, 409);
  assert.equal((await prisma.promotionalVoucher.findUniqueOrThrow({ where: { id: fullVoucher.id } })).uses, 0);
  await prisma.event.update({ where: { id: event.id }, data: { settings: { purchaseLimitPerAccount: 3 } } });
  const partial = await post('preview', selection);
  assert.equal(partial.json().remainingDueMinor, 4000);
  assert.equal(partial.json().checkoutAvailable, false);
  assert.equal((await post('redeem', voucherInput)).statusCode, 200);
  assert.equal(await prisma.ticket.count({ where: { eventId: event.id, ownerId: buyer.id } }), 3);
  assert.equal(await prisma.giftCardEntry.count({ where: { giftCardId: gift.id, kind: 'spend' } }), 2);

 } finally {
  await app.close();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  Object.assign(config, { frontendUrl, apiBaseUrl });
  if(fullVoucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId:fullVoucherId}});await prisma.promotionalVoucher.delete({where:{id:fullVoucherId}});}
  if(voucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId}});await prisma.promotionalVoucher.delete({where:{id:voucherId}});}
  if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
  if(eventId){await prisma.ticket.deleteMany({where:{eventId}});await prisma.ticketTier.deleteMany({where:{eventId}});await prisma.event.delete({where:{id:eventId}});}
  await prisma.payment.deleteMany({where:{userId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
