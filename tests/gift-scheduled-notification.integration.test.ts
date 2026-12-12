import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { reconcileScheduledGiftDelivery } from '../src/services/scheduled-gift-delivery.service';

test('scheduled notification retries unavailable queue and skips submitted gifts', async () => {
  const suffix=randomUUID();
  const buyer=await prisma.user.create({data:{email:'scheduled-'+suffix+'@example.test'}});
  let paymentId:string|undefined;
  let giftId:string|undefined;
  try {
    const payment=await prisma.payment.create({data:{userId:buyer.id,amount:25,currency:'USD',paymentMethod:'free',status:'completed'}});
    paymentId=payment.id;
    const now=new Date();
    const gift=await prisma.giftCard.create({data:{paymentId,purchaserId:buyer.id,recipientEmail:'recipient-'+suffix+'@example.test',codeHash:suffix,currency:'USD',originalMinor:2500,balanceMinor:2500,scope:'universal',design:'Signature',deliveryAt:new Date(now.getTime()+3600000)}});
    giftId=gift.id;
    let calls=0;
    const dispatch=async(id:string)=>{if(id===gift.id)calls++;return {queued:false};};
    await reconcileScheduledGiftDelivery(now,dispatch);
    assert.equal(calls,0);
    await prisma.giftCard.update({where:{id:gift.id},data:{deliveryAt:new Date(now.getTime()-1000)}});
    await reconcileScheduledGiftDelivery(now,dispatch);
    assert.equal(calls,1);
    assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).notificationSubmittedAt,null);
    await reconcileScheduledGiftDelivery(now,async(id)=>{if(id===gift.id)calls++;return {queued:id===gift.id};});
    assert.equal(calls,2);
    assert.ok((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).notificationSubmittedAt);
    await reconcileScheduledGiftDelivery(now,dispatch);
    assert.equal(calls,2);
  } finally {
    if(giftId)await prisma.giftCard.delete({where:{id:giftId}});
    if(paymentId)await prisma.payment.delete({where:{id:paymentId}});
    await prisma.user.delete({where:{id:buyer.id}});
  }
});
