import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { completeCoveredCheckout } from '../src/services/gift-checkout.service';

test('covered checkout issues tickets once and records gift, voucher and settlement atomically', async () => {
 const suffix=randomUUID(); const users:string[]=[]; let eventId:string|undefined;
 let giftId:string|undefined;let voucherId:string|undefined;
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
 } finally {
  if(voucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId}});await prisma.promotionalVoucher.delete({where:{id:voucherId}});}
  if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
  if(eventId){await prisma.ticket.deleteMany({where:{eventId}});await prisma.ticketTier.deleteMany({where:{eventId}});await prisma.event.delete({where:{id:eventId}});}
  await prisma.payment.deleteMany({where:{userId:{in:users}}});await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
