import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { confirmGiftFunding } from '../src/services/gift-card.service';

test('trusted funding confirmation rejects mismatches and recovers completed unissued gifts', async () => {
 const user=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
 const ids:string[]=[];
 try {
  for(const status of ['pending','completed'] as const){
   const reference=randomUUID();
   const p=await prisma.payment.create({data:{userId:user.id,amount:25,currency:'USD',paymentMethod:'paynow_zw',providerReference:reference,status,metadataJson:{type:'gift_card',recipientEmail:user.email,design:'Signature',scope:'universal'}}});
   ids.push(p.id);
   const evidence={reference,currency:'USD',amountMinor:2500,status:'paid'};
   await assert.rejects(confirmGiftFunding(p.id,{...evidence,amountMinor:2499}));
   assert.equal(await prisma.giftCard.count({where:{paymentId:p.id}}),0);
   assert.equal((await prisma.payment.findUniqueOrThrow({where:{id:p.id}})).status,status);
   const results=await Promise.all([confirmGiftFunding(p.id,evidence),confirmGiftFunding(p.id,evidence)]);
   assert.deepEqual(results[0],results[1]);
   const card=await prisma.giftCard.findUniqueOrThrow({where:{paymentId:p.id}});
   assert.equal(card.balanceMinor,2500);
   assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:card.id,kind:'issue'}}),1);
  }
 }finally{
  await prisma.giftCardEntry.deleteMany({where:{card:{paymentId:{in:ids}}}});
  await prisma.giftCard.deleteMany({where:{paymentId:{in:ids}}});
  await prisma.payment.deleteMany({where:{id:{in:ids}}});
  await prisma.user.delete({where:{id:user.id}});
 }
});
