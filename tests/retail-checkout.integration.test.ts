import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import prisma from '../src/lib/prisma';
import {registerMerchant,createMerchantBranch} from '../src/services/merchant.service';
import {prepareGiftCheckoutRecord,getRetailCheckoutStatus,listRetailCheckoutHistory} from '../src/services/gift-checkout-initiation.service';
test('retail checkout retries cannot create duplicate payment records',async()=>{
 const old=process.env.GIFT_FUNDING_TEST_ENABLED,currency=process.env.GIFT_PAYNOW_TEST_CURRENCY;
 process.env.GIFT_FUNDING_TEST_ENABLED='true';process.env.GIFT_PAYNOW_TEST_CURRENCY='USD';
 const users:string[]=[];let merchantId:string|undefined;
 try{
 for(let i=0;i<3;i++)users.push((await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date()}})).id);
 const [owner,buyer,other]=users;
 const m=await registerMerchant(owner,{legalName:'Checkout test',displayName:'Checkout test',country:'ZW'});merchantId=m.id;
 await createMerchantBranch(owner,m.id,{name:'Outlet',address:'Test address'});
 await prisma.merchant.update({where:{id:m.id},data:{status:'verified'}});
 await prisma.merchantGiftProduct.create({data:{merchantId:m.id,kind:'stored_value',status:'published',title:'Gift',description:'Test gift',terms:'Test terms',brandColor:'#000000',accentColor:'#ffffff',faceValueMinor:1000,salePriceMinor:1000}});
 const purchase={merchantIds:[m.id],amountMinor:1000,currency:'USD',recipientEmail:'recipient@example.test'},key=randomUUID();
 await Promise.allSettled([prepareGiftCheckoutRecord(buyer,purchase,key),prepareGiftCheckoutRecord(buyer,purchase,key)]);
 const record=await prepareGiftCheckoutRecord(buyer,purchase,key);
 assert.equal(record.reused,true);
 assert.equal(await prisma.payment.count({where:{userId:buyer}}),1);
 await assert.rejects(prepareGiftCheckoutRecord(buyer,{...purchase,amountMinor:1100},key));
 await assert.rejects(getRetailCheckoutStatus(other,record.paymentId));
 assert.equal((await getRetailCheckoutStatus(buyer,record.paymentId)).fulfillmentStatus,'not_issued');
 assert.equal((await listRetailCheckoutHistory(buyer,1)).items.length,1);
 assert.equal((await listRetailCheckoutHistory(other,1)).items.length,0);
 }finally{
 await prisma.giftCheckoutKey.deleteMany({where:{userId:{in:users}}});
 await prisma.payment.deleteMany({where:{userId:{in:users}}});
 if(merchantId){await prisma.merchantGiftProduct.deleteMany({where:{merchantId}});await prisma.merchantBranch.deleteMany({where:{merchantId}});await prisma.merchantMember.deleteMany({where:{merchantId}});await prisma.merchant.delete({where:{id:merchantId}});}
 await prisma.user.deleteMany({where:{id:{in:users}}});
 if(old===undefined)delete process.env.GIFT_FUNDING_TEST_ENABLED;else process.env.GIFT_FUNDING_TEST_ENABLED=old;
 if(currency===undefined)delete process.env.GIFT_PAYNOW_TEST_CURRENCY;else process.env.GIFT_PAYNOW_TEST_CURRENCY=currency;
 }
});
