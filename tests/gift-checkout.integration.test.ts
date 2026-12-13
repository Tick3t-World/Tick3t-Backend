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
 let giftId:string|undefined;let voucherId:string|undefined;let fullVoucherId:string|undefined;let partialVoucherId:string|undefined;
 const savedEnv = Object.fromEntries(['SMILEPAY_SANDBOX_ENABLED', 'SMILEPAY_API_KEY', 'SMILEPAY_API_SECRET', 'NODE_ENV'].map(key => [key, process.env[key]]));
 const { frontendUrl, apiBaseUrl } = config;
 const originalFetch = globalThis.fetch;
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
  assert.equal(partial.json().checkoutAvailable, true);
  assert.equal((await post('redeem', voucherInput)).statusCode, 200);
  assert.equal(await prisma.ticket.count({ where: { eventId: event.id, ownerId: buyer.id } }), 3);
  assert.equal(await prisma.giftCardEntry.count({ where: { giftCardId: gift.id, kind: 'spend' } }), 2);

  await prisma.event.update({ where: { id: event.id }, data: { settings: { purchaseLimitPerAccount: 4 } } });
  const partialCode = randomUUID();
  const partialVoucher = await prisma.promotionalVoucher.create({ data: {
    codeHash: createHash('sha256').update(partialCode).digest('hex'), currency: 'USD', fixedMinor: 800,
    startsAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 1_800_000), maxUses: 1, eventId: event.id, organizerId: org.id,
  } });
  partialVoucherId = partialVoucher.id;
  const ticketPath = '/payments/smilepay/tickets';
  const charges: number[] = [];
  let providerState = 'PENDING';
  let reportedAmount = '32.00';
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    if (target.endsWith('/payments/initiate-transaction')) {
      const request = JSON.parse(String(options?.body));
      charges.push(request.amount);
      return Response.json({
        responseCode: '00', orderReference: request.orderReference,
        paymentUrl: 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?test=only',
      });
    }
    const status = target.match(/\/transaction\/(T3S-[a-f0-9]{32})\/status\/check$/);
    assert.ok(status, 'expected the sandbox status endpoint');
    return Response.json({ orderReference: status[1], status: providerState, amount: reportedAmount, currencyCode: '840' });
  };
  const adjusted = {
    eventId: event.id, ticketTierId: tier.id, quantity: 1, checkoutKey: randomUUID(),
    adjustments: { giftId: gift.id, voucherCode: partialCode, expected: { subtotalMinor: 5000, discountMinor: 800, giftAppliedMinor: 1000 } },
  };
  const start = (payload: object) => app.inject({ url: ticketPath, method: 'POST', headers: headers(buyer), payload });
  const check = (id: string) => app.inject({ url: ticketPath + '/' + id + '/check', method: 'POST', headers: headers(buyer), payload: {} });
  const voucherUses = async () => (await prisma.promotionalVoucher.findUniqueOrThrow({ where: { id: partialVoucher.id } })).uses;
  const balance = async () => (await prisma.giftCard.findUniqueOrThrow({ where: { id: gift.id } })).balanceMinor;
  const stock = async () => (await prisma.ticketTier.findUniqueOrThrow({ where: { id: tier.id } })).remainingSupply;

  const quote = await post('preview', { ...selection, voucherCode: partialCode });
  assert.equal(quote.json().remainingDueMinor, 3200);
  assert.equal(quote.json().checkoutAvailable, true);
  const invalid = await start({ ...adjusted, adjustments: { ...adjusted.adjustments, expected: { ...adjusted.adjustments.expected, giftAppliedMinor: 1001 } } });
  assert.equal(invalid.statusCode, 409);
  assert.equal(await balance(), 1000);
  assert.equal(await voucherUses(), 0);

  const attempts = await Promise.all([start(adjusted), start(adjusted)]);
  assert.deepEqual(attempts.map(result => result.statusCode), [201, 201]);
  const pending = attempts[0].json();
  assert.equal(attempts[1].json().paymentId, pending.paymentId);
  assert.deepEqual(charges, [32]);
  assert.equal(pending.amount, '32.00');
  assert.equal(pending.giftAppliedMinor, 1000);
  assert.equal(pending.discountMinor, 800);
  assert.equal(await balance(), 0);
  assert.equal(await voucherUses(), 1);
  assert.equal(await stock(), 6);
  const attemptUrl = ticketPath + '/event/' + event.id + '/attempt/' + adjusted.checkoutKey;
  assert.equal((await app.inject({ url: attemptUrl, headers: headers(buyer) })).json().checkout.paymentId, pending.paymentId);
  assert.deepEqual((await app.inject({ url: attemptUrl, headers: headers(org) })).json(), { checkout: null });
  assert.equal((await check(pending.paymentId)).json().status, 'pending');

  providerState = 'PAID';
  reportedAmount = '42.00';
  assert.equal((await check(pending.paymentId)).statusCode, 502);
  assert.equal(await balance(), 0);
  assert.equal(await voucherUses(), 1);
  assert.equal(await prisma.ticket.count({ where: { eventId: event.id, ownerId: buyer.id } }), 3);

  providerState = 'CANCELLED';
  const cancelled = await Promise.all([check(pending.paymentId), check(pending.paymentId)]);
  assert.deepEqual(cancelled.map(result => result.json().status), ['failed', 'failed']);
  assert.equal(await stock(), 7);
  assert.equal(await balance(), 1000);
  assert.equal(await voucherUses(), 0);
  assert.equal(await prisma.voucherRedemption.count({ where: { voucherId: partialVoucher.id } }), 0);
  assert.equal(await prisma.giftCardEntry.count({ where: { giftCardId: gift.id, kind: 'release' } }), 1);

  const retried = (await start({ ...adjusted, checkoutKey: randomUUID() })).json();
  assert.deepEqual(charges, [32, 32]);
  assert.notEqual(retried.paymentId, pending.paymentId);
  providerState = 'PAID';
  reportedAmount = '32.00';
  const completed = await Promise.all([check(retried.paymentId), check(retried.paymentId)]);
  assert.deepEqual(completed.map(result => result.json().status), ['completed', 'completed']);
  assert.deepEqual(completed[0].json().tickets, completed[1].json().tickets);
  const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: completed[0].json().tickets[0] } });
  assert.equal(Number(ticket.purchasePrice), 42);
  assert.equal(Number(ticket.originalPrice), 50);
  assert.equal(await stock(), 6);
  assert.equal(await balance(), 0);
  assert.equal(await voucherUses(), 1);
  assert.equal(await prisma.ticket.count({ where: { eventId: event.id, ownerId: buyer.id } }), 4);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: retried.paymentId } })).recipientAmount, null);

 } finally {
  globalThis.fetch = originalFetch;
  await app.close();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  Object.assign(config, { frontendUrl, apiBaseUrl });
  if(partialVoucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId:partialVoucherId}});await prisma.promotionalVoucher.delete({where:{id:partialVoucherId}});}
  if(fullVoucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId:fullVoucherId}});await prisma.promotionalVoucher.delete({where:{id:fullVoucherId}});}
  if(voucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId}});await prisma.promotionalVoucher.delete({where:{id:voucherId}});}
  if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
  if(eventId){await prisma.smileTicketCheckout.deleteMany({where:{eventId}});await prisma.ticket.deleteMany({where:{eventId}});await prisma.ticketTier.deleteMany({where:{eventId}});await prisma.event.delete({where:{id:eventId}});}
  await prisma.payment.deleteMany({where:{userId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
