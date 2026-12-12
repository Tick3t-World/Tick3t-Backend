import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { claimGiftCard, recoverReceivedGift, listUnclaimedGifts, getGiftWallet, resendGiftNotification, rescheduleGiftDelivery, prepareGiftQuote } from '../src/services/gift-card.service';

test('scheduled gift is hidden until due and only purchaser can reschedule', async () => {
  const suffix = randomUUID();
  const users: string[] = [];
  let paymentId: string | undefined;
  let giftId: string | undefined;
  try {
    for (const role of ['buyer','recipient','other']) {
      const user = await prisma.user.create({data:{email:role+'-'+suffix+'@example.test',emailVerifiedAt:new Date()}});
      users.push(user.id);
    }
    const [buyer, recipient, other] = users;
    const payment = await prisma.payment.create({data:{userId:buyer,amount:25,currency:'USD',paymentMethod:'free',status:'completed'}});
    paymentId = payment.id;
    const code = randomUUID();
    const gift = await prisma.giftCard.create({data:{paymentId,purchaserId:buyer,recipientEmail:'recipient-'+suffix+'@example.test',codeHash:createHash('sha256').update(code).digest('hex'),currency:'USD',originalMinor:2500,balanceMinor:2500,scope:'universal',design:'Signature',deliveryAt:new Date(Date.now()+3600000)}});
    giftId = gift.id;
    assert.equal((await listUnclaimedGifts(recipient)).length,0);
    await assert.rejects(claimGiftCard(recipient,code));
    await assert.rejects(recoverReceivedGift(recipient,gift.id));
    await assert.rejects(resendGiftNotification(buyer,gift.id));
    const next = new Date(Date.now()+7200000).toISOString();
    await assert.rejects(rescheduleGiftDelivery(other,gift.id,{deliveryAt:next}));
    await assert.rejects(rescheduleGiftDelivery(recipient,gift.id,{deliveryAt:next}));
    await assert.rejects(rescheduleGiftDelivery(buyer,gift.id,{deliveryAt:new Date(0).toISOString()}));
    await rescheduleGiftDelivery(buyer,gift.id,{deliveryAt:next});
    assert.equal((await getGiftWallet(buyer)).sent[0].deliveryAt?.toISOString(),next);
    await prisma.giftCard.update({where:{id:gift.id},data:{deliveryAt:new Date(Date.now()-1000)}});
    assert.equal((await listUnclaimedGifts(recipient))[0].id,gift.id);
    await assert.rejects(rescheduleGiftDelivery(buyer,gift.id,{deliveryAt:next}));
    await recoverReceivedGift(recipient,gift.id);
    assert.equal((await getGiftWallet(recipient)).received[0].balanceMinor,2500);
  } finally {
    if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
    if(paymentId)await prisma.payment.delete({where:{id:paymentId}});
    await prisma.user.deleteMany({where:{id:{in:users}}});
  }
});

test('scheduled quote validates date without enabling funding', async () => {
  const input={amountMinor:2500,currency:'USD',recipientEmail:'recipient@example.test',design:'Signature',scope:'universal'};
  await assert.rejects(prepareGiftQuote({...input,deliveryAt:new Date(0).toISOString()}));
  const quote=await prepareGiftQuote({...input,deliveryAt:new Date(Date.now()+3600000).toISOString()});
  assert.equal(quote.paymentAvailable,false);
  assert.equal(quote.scheduledDeliveryAvailable,false);
});
