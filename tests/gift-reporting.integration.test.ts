import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { issueVerifiedGift } from '../src/services/gift-card.service';
import { getGiftLiabilitySummary } from '../src/services/gift-reporting.service';

test('issued gift balance reconciles with its ledger', async () => {
 const user=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
 let paymentId:string|undefined;
 try {
  const p=await prisma.payment.create({data:{userId:user.id,amount:25,currency:'USD',paymentMethod:'paynow_zw',status:'completed',metadataJson:{type:'gift_card',recipientEmail:user.email,design:'Signature',scope:'universal'}}});
  paymentId=p.id;
  const gift=await issueVerifiedGift(p.id);
  // Scope the assertion to this fixture; other integration tests run concurrently.
  const card=await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id},include:{entries:true}});
  assert.equal(card.balanceMinor,2500);
  assert.equal(card.entries.reduce((sum,e)=>sum+e.deltaMinor,0),card.balanceMinor);
  const summary=await getGiftLiabilitySummary();
  assert.equal(summary.currency,'USD');
  assert.equal(summary.differenceMinor,summary.outstandingMinor-summary.ledgerBalanceMinor);
  assert.ok(summary.issuedMinor>=2500);
 }finally{
  if(paymentId){await prisma.giftCardEntry.deleteMany({where:{card:{paymentId}}});await prisma.giftCard.deleteMany({where:{paymentId}});await prisma.payment.delete({where:{id:paymentId}});}
  await prisma.user.delete({where:{id:user.id}});
 }
});
