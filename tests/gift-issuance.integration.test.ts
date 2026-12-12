import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { issueVerifiedGift } from '../src/services/gift-card.service';

test('gift issuance rejects pending payment and creates one funded ledger under concurrent retries', async () => {
 const user=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
 let paymentId:string|undefined;
 try {
  const payment=await prisma.payment.create({data:{userId:user.id,amount:25,currency:'USD',paymentMethod:'paynow_zw',status:'pending',metadataJson:{type:'gift_card',recipientEmail:user.email,design:'Signature',scope:'universal'}}});
  paymentId=payment.id;
  await assert.rejects(issueVerifiedGift(payment.id));
  assert.equal(await prisma.giftCard.count({where:{paymentId}}),0);
  await prisma.payment.update({where:{id:payment.id},data:{status:'completed'}});
  const results=await Promise.all([issueVerifiedGift(payment.id),issueVerifiedGift(payment.id)]);
  assert.equal(results[0].id,results[1].id);
  assert.equal(results.filter(r=>r.code!==null).length,1);
  const card=await prisma.giftCard.findUniqueOrThrow({where:{paymentId}});
  assert.equal(card.balanceMinor,2500);
  assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:card.id,kind:'issue',deltaMinor:2500}}),1);
 }finally{
  if(paymentId){await prisma.giftCardEntry.deleteMany({where:{card:{paymentId}}});await prisma.giftCard.deleteMany({where:{paymentId}});await prisma.payment.delete({where:{id:paymentId}});}
  await prisma.user.delete({where:{id:user.id}});
 }
});
