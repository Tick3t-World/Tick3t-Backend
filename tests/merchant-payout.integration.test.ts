import {verifySandboxPayoutDestination} from '../src/services/merchant-payout-destination.service';
import {manageRetailFundingHold} from '../src/services/retail-funding-hold.service';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import prisma from '../src/lib/prisma';
import {registerMerchant,createMerchantBranch} from '../src/services/merchant.service';
import {requestRetailPayout,reviewRetailPayout,getRetailPayoutBalance} from '../src/services/merchant-retail-payout.service';
import {confirmSandboxRetailPayout} from '../src/services/merchant-payout-confirmation.service';
test('payout reservations cannot overcommit earnings and settlement requires independent approval',async()=>{
 const old=process.env.RETAIL_PAYOUT_TEST_ENABLED;process.env.RETAIL_PAYOUT_TEST_ENABLED='true';
 const oldReserve=process.env.RETAIL_SETTLEMENT_RESERVE_BPS;process.env.RETAIL_SETTLEMENT_RESERVE_BPS='0';
 const users:string[]=[];let merchantId:string|undefined,productId:string|undefined,paymentId:string|undefined;
 try{
 for(let i=0;i<3;i++)users.push((await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date()}})).id);
 const [owner,customer,admin]=users;
 await prisma.userRole.upsert({where:{userId:admin},create:{userId:admin,role:'admin'},update:{role:'admin'}});
 const m=await registerMerchant(owner,{legalName:'Payout test',displayName:'Payout test',country:'ZW'});merchantId=m.id;
 const branch=await createMerchantBranch(owner,m.id,{name:'Outlet',address:'Test address'});
 await prisma.merchant.update({where:{id:m.id},data:{status:'verified'}});
 const p=await prisma.merchantGiftProduct.create({data:{merchantId:m.id,kind:'paid_voucher',status:'published',title:'Voucher',description:'Test voucher',terms:'Single use',brandColor:'#000000',accentColor:'#ffffff',salePriceMinor:1000}});productId=p.id;
 const payment=await prisma.payment.create({data:{userId:customer,amount:10,currency:'USD',paymentMethod:'paynow_zw',status:'completed'}});paymentId=payment.id;
 const voucher=await prisma.retailVoucherEntitlement.create({data:{productId:p.id,paymentId:payment.id,purchaserId:customer,recipientEmail:'test@example.test',ownerId:customer,kind:'paid_voucher',productSnapshot:{},redeemedAt:new Date()}});
 await prisma.retailVoucherUse.create({data:{voucherId:voucher.id,presentationId:randomUUID(),merchantId:m.id,branchId:branch.id,cashierId:owner,customerId:customer,grossMinor:1000,feeMinor:100,netMinor:900,currency:'USD'}});
 const a={amountMinor:700,requestKey:randomUUID()},b={amountMinor:700,requestKey:randomUUID()};
 await assert.rejects(requestRetailPayout(customer,m.id,a));
 await assert.rejects(requestRetailPayout(owner,m.id,a));
 const providerAccountRef='sandbox_'+randomUUID();
 await assert.rejects(verifySandboxPayoutDestination(owner,{merchantId:m.id,provider:'sandbox',providerAccountRef,status:'verified'}));
 await verifySandboxPayoutDestination(admin,{merchantId:m.id,provider:'sandbox',providerAccountRef,status:'verified'});
 process.env.RETAIL_SETTLEMENT_RESERVE_BPS='3000';
 assert.equal((await getRetailPayoutBalance(owner,m.id)).availableMinor,630);
 await assert.rejects(requestRetailPayout(owner,m.id,a));
 process.env.RETAIL_SETTLEMENT_RESERVE_BPS='0';
 const results=await Promise.allSettled([requestRetailPayout(owner,m.id,a),requestRetailPayout(owner,m.id,b)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const payout=await prisma.merchantRetailPayout.findFirstOrThrow({where:{merchantId:m.id}});
 assert.equal((await getRetailPayoutBalance(owner,m.id)).availableMinor,200);
 assert.equal((await requestRetailPayout(owner,m.id,{amountMinor:700,requestKey:payout.requestKey})).id,payout.id);
 await assert.rejects(reviewRetailPayout(owner,payout.id,{decision:'approved'}));
 const evidence={payoutId:payout.id,merchantId:m.id,reference:randomUUID(),providerAccountRef,amountMinor:700,currency:'USD',status:'settled'};
 await assert.rejects(confirmSandboxRetailPayout(evidence));
 await reviewRetailPayout(admin,payout.id,{decision:'approved'});
 await assert.rejects(confirmSandboxRetailPayout({...evidence,amountMinor:701}));
 await assert.rejects(confirmSandboxRetailPayout({...evidence,providerAccountRef:'wrong'}));
 await assert.rejects(manageRetailFundingHold(owner,payment.id,{action:'hold',reason:'Test disputed payment'}));
 await manageRetailFundingHold(admin,payment.id,{action:'hold',reason:'Test disputed payment'});
 assert.equal((await getRetailPayoutBalance(owner,m.id)).availableMinor,-700);
 await assert.rejects(confirmSandboxRetailPayout(evidence));
 await manageRetailFundingHold(admin,payment.id,{action:'release',reason:'Test dispute resolved'});
 assert.equal(await prisma.retailFundingHoldAudit.count({where:{paymentId:payment.id}}),2);
 await prisma.payment.update({where:{id:payment.id},data:{status:'refunded'}});
 assert.equal((await getRetailPayoutBalance(owner,m.id)).availableMinor,-700);
 await assert.rejects(confirmSandboxRetailPayout(evidence));
 await prisma.payment.update({where:{id:payment.id},data:{status:'completed'}});
 await confirmSandboxRetailPayout(evidence);await confirmSandboxRetailPayout(evidence);
 assert.equal((await getRetailPayoutBalance(owner,m.id)).availableMinor,200);
 }finally{
 if(merchantId){await prisma.merchantRetailPayoutDestination.deleteMany({where:{merchantId}});await prisma.merchantRetailPayout.deleteMany({where:{merchantId}});await prisma.retailVoucherUse.deleteMany({where:{merchantId}});}
 if(productId){await prisma.retailVoucherEntitlement.deleteMany({where:{productId}});await prisma.merchantGiftProduct.delete({where:{id:productId}});}
 if(paymentId){await prisma.retailFundingHoldAudit.deleteMany({where:{paymentId}});await prisma.retailFundingHold.deleteMany({where:{paymentId}});await prisma.payment.delete({where:{id:paymentId}});}
 if(merchantId){await prisma.merchantBranch.deleteMany({where:{merchantId}});await prisma.merchantMember.deleteMany({where:{merchantId}});await prisma.merchant.delete({where:{id:merchantId}});}
 await prisma.user.deleteMany({where:{id:{in:users}}});
 if(oldReserve===undefined)delete process.env.RETAIL_SETTLEMENT_RESERVE_BPS;else process.env.RETAIL_SETTLEMENT_RESERVE_BPS=oldReserve;
 if(old===undefined)delete process.env.RETAIL_PAYOUT_TEST_ENABLED;else process.env.RETAIL_PAYOUT_TEST_ENABLED=old;
 }
});
