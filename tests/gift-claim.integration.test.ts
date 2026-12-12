import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { claimGiftCard, recoverReceivedGift, getGiftWallet } from '../src/services/gift-card.service';

test('gift ownership is isolated and concurrent claims record exactly one ledger entry', async () => {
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
    const email = 'recipient-'+suffix+'@example.test';
    const payment = await prisma.payment.create({data:{userId:buyer,amount:25,currency:'USD',paymentMethod:'free',status:'completed'}});
    paymentId = payment.id;
    const code = randomUUID();
    const gift = await prisma.giftCard.create({data:{paymentId,purchaserId:buyer,recipientEmail:email,codeHash:createHash('sha256').update(code).digest('hex'),currency:'USD',originalMinor:2500,balanceMinor:2500,scope:'universal',design:'Signature'}});
    giftId = gift.id;
    await assert.rejects(claimGiftCard(other,code));
    await assert.rejects(recoverReceivedGift(other,gift.id));
    const outcomes = await Promise.allSettled([claimGiftCard(recipient,code),recoverReceivedGift(recipient,gift.id)]);
    assert.ok(outcomes.some(r=>r.status==='fulfilled'));
    assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).ownerId,recipient);
    assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:gift.id,kind:'claim'}}),1);
    assert.equal((await getGiftWallet(other)).received.length,0);
    assert.equal((await getGiftWallet(recipient)).received[0].balanceMinor,2500);
    assert.equal((await getGiftWallet(buyer)).sent[0].claimed,true);
  } finally {
    if(giftId){await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
    if(paymentId)await prisma.payment.delete({where:{id:paymentId}});
    await prisma.user.deleteMany({where:{id:{in:users}}});
  }
});
