import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import prisma from '../src/lib/prisma';
import {registerMerchant,createMerchantBranch} from '../src/services/merchant.service';
import {issueVerifiedGift} from '../src/services/gift-card.service';
import {createRetailGiftToken} from '../src/services/retail-gift-token.service';
import {requestRetailRedemption,approveRetailRedemption,declineRetailRedemption} from '../src/services/retail-redemption.service';

test('retail redemption requires owner approval and cannot overspend or duplicate settlement',async()=>{
 const users:string[]=[];let merchantId:string|undefined,paymentId:string|undefined,giftId:string|undefined;
 try{
  for(let i=0;i<3;i++){const u=await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date()}});users.push(u.id);}
  const [cashier,customer,other]=users;
  const merchant=await registerMerchant(cashier,{legalName:'Retail test',displayName:'Retail test',country:'ZW'});merchantId=merchant.id;
  const branch=await createMerchantBranch(cashier,merchant.id,{name:'Test outlet',address:'Test address'});
  await prisma.merchant.update({where:{id:merchant.id},data:{status:'verified'}});
  await prisma.merchantGiftProduct.create({data:{merchantId:merchant.id,kind:'stored_value',status:'published',title:'Test gift',description:'Test gift',terms:'Test gift terms',brandColor:'#000000',accentColor:'#ffffff',faceValueMinor:1000,salePriceMinor:1000}});
  const recipient=await prisma.user.findUniqueOrThrow({where:{id:customer}});
  const payment=await prisma.payment.create({data:{userId:customer,amount:10,currency:'USD',paymentMethod:'paynow_zw',status:'completed',metadataJson:{type:'gift_card',recipientEmail:recipient.email,design:'Signature',scope:'multi_store',merchantIds:[merchant.id]}}});paymentId=payment.id;
  const gift=await issueVerifiedGift(payment.id);giftId=gift.id;
  await prisma.giftCard.update({where:{id:gift.id},data:{ownerId:customer}});
  const token=(await createRetailGiftToken(customer,gift.id)).token;
  const input={token,merchantId:merchant.id,branchId:branch.id,amountMinor:700};
  await assert.rejects(requestRetailRedemption(other,input));
  const a=await requestRetailRedemption(cashier,input);
  await assert.rejects(requestRetailRedemption(cashier,input));
  await assert.rejects(approveRetailRedemption(other,a.id));
  await assert.rejects(approveRetailRedemption(customer,a.id));
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,1000);
  await prisma.merchantRetailFeePolicy.create({data:{merchantId:merchant.id,basisPoints:850,updatedBy:cashier}});
  const b=await requestRetailRedemption(cashier,{...input,token:(await createRetailGiftToken(customer,gift.id)).token});
  const results=await Promise.allSettled([approveRetailRedemption(customer,a.id),approveRetailRedemption(customer,b.id)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const completed=await prisma.retailGiftRedemption.findFirstOrThrow({where:{giftCardId:gift.id,status:'completed'}});
  await approveRetailRedemption(customer,completed.id);
  const credit=await prisma.retailSettlementCredit.findUniqueOrThrow({where:{redemptionId:completed.id}});
  assert.equal(credit.grossMinor,700);assert.equal(credit.feeMinor,60);assert.equal(credit.netMinor,640);
  assert.equal((await prisma.giftCard.findUniqueOrThrow({where:{id:gift.id}})).balanceMinor,300);
  assert.equal(await prisma.giftCardEntry.count({where:{giftCardId:gift.id,kind:'retail_spend'}}),1);
  const pending=await requestRetailRedemption(cashier,{...input,amountMinor:100,token:(await createRetailGiftToken(customer,gift.id)).token});
  await declineRetailRedemption(customer,pending.id);await assert.rejects(approveRetailRedemption(customer,pending.id));
 }finally{
  if(giftId){await prisma.retailSettlementCredit.deleteMany({where:{redemption:{giftCardId:giftId}}});await prisma.retailGiftRedemption.deleteMany({where:{giftCardId:giftId}});await prisma.giftMerchantRestriction.deleteMany({where:{giftCardId:giftId}});await prisma.giftCardEntry.deleteMany({where:{giftCardId:giftId}});await prisma.giftCard.delete({where:{id:giftId}});}
  if(paymentId)await prisma.payment.delete({where:{id:paymentId}});
  if(merchantId){await prisma.merchantRetailFeePolicy.deleteMany({where:{merchantId}});await prisma.merchantGiftProduct.deleteMany({where:{merchantId}});await prisma.merchantBranch.deleteMany({where:{merchantId}});await prisma.merchantMember.deleteMany({where:{merchantId}});await prisma.merchant.delete({where:{id:merchantId}});}
  await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
