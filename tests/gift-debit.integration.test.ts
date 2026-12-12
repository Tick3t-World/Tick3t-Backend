import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { debitGiftInTransaction } from '../src/services/gift-card.service';

test('concurrent debits cannot overspend and failed transactions restore balance', async () => {
 const user=await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date()}});
 const payments:string[]=[];let giftId:string|undefined;
 try {
  for(let i=0;i<4;i++){const p=await prisma.payment.create({data:{userId:user.id,eventId:'test-event',amount:0,currency:'USD',paymentMethod:'free',status:i===0?'completed':'processing'}});payments.push(p.id);}
  const gift=await prisma.giftCard.create({data:{paymentId:payments[0],purchaserId:user.id,ownerId:user.id,recipientEmail:user.email,codeHash:createHash('sha256').update(randomUUID()).digest('hex'),currency:'USD',originalMinor:1000,balanceMinor:1000,scope:'universal',design:'Signature'}});
  giftId=gift.id;
  const args={giftId:gift.id,userId:user.id,eventId:'test-event',organizerId:'test-organizer',currency:'USD'};
  await assert.rejects(prisma.$transaction(async tx=>{await debitGiftInTransaction(tx,{...args,paymentId:payments[3],amountMinor:100});throw new Error('simulated fulfillment failure');}));
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,1000);
  assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:gift.id}}),0);
  const outcomes=await Promise.allSettled(payments.slice(1,3).map(paymentId=>prisma.$transaction(tx=>debitGiftInTransaction(tx,{...args,paymentId,amountMinor:700}))));
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,300);
  assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:gift.id}}),1);
 }finally{
  if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
  await prisma.payment.deleteMany({where:{id:{in:payments}}});await prisma.user.delete({where:{id:user.id}});
 }
});
