import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import prisma from '../src/lib/prisma';
import {registerMerchant,createMerchantBranch} from '../src/services/merchant.service';
import {claimPromotionalRetailVoucher} from '../src/services/retail-voucher.service';
import {createRetailVoucherToken} from '../src/services/retail-voucher-token.service';
import {requestVoucherRedemption,approveVoucherRequest} from '../src/services/retail-voucher-redemption.service';

test('limited promotional campaign and single-use redemption remain atomic',async()=>{
 const users:string[]=[];let merchantId:string|undefined,productId:string|undefined;
 try{
 for(let i=0;i<3;i++)users.push((await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date()}})).id);
 const [cashier,a,b]=users;
 const merchant=await registerMerchant(cashier,{legalName:'Voucher test',displayName:'Voucher test',country:'ZW'});merchantId=merchant.id;
 const branch=await createMerchantBranch(cashier,merchant.id,{name:'Outlet',address:'Test address'});
 await prisma.merchant.update({where:{id:merchant.id},data:{status:'verified'}});
 const product=await prisma.merchantGiftProduct.create({data:{merchantId:merchant.id,kind:'promotional_voucher',status:'published',title:'Free offer',description:'Test offer',terms:'Single use only',brandColor:'#000000',accentColor:'#ffffff',salePriceMinor:0}});productId=product.id;
 await prisma.retailVoucherCampaign.create({data:{productId:product.id,startsAt:new Date(Date.now()-1000),expiresAt:new Date(Date.now()+600000),maxClaims:1}});
 const claims=await Promise.allSettled([claimPromotionalRetailVoucher(a,product.id),claimPromotionalRetailVoucher(b,product.id)]);
 assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
 const voucher=await prisma.retailVoucherEntitlement.findFirstOrThrow({where:{productId:product.id}});
 const owner=voucher.ownerId!;const other=owner===a?b:a;
 assert.equal((await claimPromotionalRetailVoucher(owner,product.id)).id,voucher.id);
 assert.equal((await prisma.retailVoucherCampaign.findUniqueOrThrow({where:{productId:product.id}})).claims,1);
 await assert.rejects(createRetailVoucherToken(other,voucher.id));
 const token=(await createRetailVoucherToken(owner,voucher.id)).token;
 const input={token,merchantId:merchant.id,branchId:branch.id};
 await assert.rejects(requestVoucherRedemption(other,input));
 const first=await requestVoucherRedemption(cashier,input);
 await assert.rejects(requestVoucherRedemption(cashier,input));
 await assert.rejects(approveVoucherRequest(other,first.id));
 const second=await requestVoucherRedemption(cashier,{...input,token:(await createRetailVoucherToken(owner,voucher.id)).token});
 const results=await Promise.allSettled([approveVoucherRequest(owner,first.id),approveVoucherRequest(owner,second.id)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const use=await prisma.retailVoucherUse.findUniqueOrThrow({where:{voucherId:voucher.id}});
 assert.equal(use.grossMinor,0);assert.equal(use.feeMinor,0);assert.equal(use.netMinor,0);
 await assert.rejects(createRetailVoucherToken(owner,voucher.id));
 }finally{
 if(productId){await prisma.retailVoucherUse.deleteMany({where:{voucher:{productId}}});await prisma.retailVoucherRequest.deleteMany({where:{voucher:{productId}}});await prisma.retailVoucherEntitlement.deleteMany({where:{productId}});await prisma.retailVoucherCampaign.deleteMany({where:{productId}});await prisma.merchantGiftProduct.delete({where:{id:productId}});}
 if(merchantId){await prisma.merchantBranch.deleteMany({where:{merchantId}});await prisma.merchantMember.deleteMany({where:{merchantId}});await prisma.merchant.delete({where:{id:merchantId}});}
 await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
