import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { consumeVoucherInTransaction } from '../src/services/voucher.service';

test('concurrent voucher consumption respects usage cap and rollback', async () => {
 const users:string[]=[];const payments:string[]=[];let voucherId:string|undefined;
 try {
  for(let i=0;i<2;i++){
   const u=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
   users.push(u.id);
   const p=await prisma.payment.create({data:{userId:u.id,eventId:'test-event',amount:0,currency:'USD',paymentMethod:'free',status:'processing'}});
   payments.push(p.id);
  }
  const v=await prisma.promotionalVoucher.create({data:{codeHash:createHash('sha256').update(randomUUID()).digest('hex'),currency:'USD',fixedMinor:100,startsAt:new Date(Date.now()-60000),expiresAt:new Date(Date.now()+3600000),maxUses:1}});
  voucherId=v.id;
  const args=(i:number)=>({voucherId:v.id,userId:users[i],paymentId:payments[i],eventId:'test-event',organizerId:'test-organizer',currency:'USD',subtotalMinor:500,expectedDiscountMinor:100});
  await assert.rejects(prisma.$transaction(async tx=>{await consumeVoucherInTransaction(tx,args(0));throw new Error('simulated fulfillment failure');}));
  assert.equal((await prisma.promotionalVoucher.findUniqueOrThrow({where:{id:v.id}})).uses,0);
  assert.equal(await prisma.voucherRedemption.count({where:{voucherId:v.id}}),0);
  const outcomes=await Promise.allSettled([0,1].map(i=>prisma.$transaction(tx=>consumeVoucherInTransaction(tx,args(i)))));
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await prisma.promotionalVoucher.findUniqueOrThrow({where:{id:v.id}})).uses,1);
  assert.equal(await prisma.voucherRedemption.count({where:{voucherId:v.id}}),1);
 } finally {
  if(voucherId){await prisma.voucherRedemption.deleteMany({where:{voucherId}});await prisma.promotionalVoucher.delete({where:{id:voucherId}});}
  await prisma.payment.deleteMany({where:{id:{in:payments}}});
  await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
