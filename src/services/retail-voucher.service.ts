import {z} from 'zod';
import prisma from '../lib/prisma';
import {validateGiftPaymentConfirmation} from './gift-payment-verification';
const snapshot=z.object({title:z.string(),terms:z.string(),merchantId:z.string(),brandColor:z.string(),accentColor:z.string(),logoUrl:z.string().url().nullable(),backgroundUrl:z.string().url().nullable()}).strict();
const metadata=z.object({type:z.literal('retail_voucher'),productId:z.string(),recipientEmail:z.string().email(),amountMinor:z.number().int().min(100).max(100000),snapshot}).strict();
export async function preparePaidRetailVoucher(userId:string,raw:unknown){
 const input=z.object({productId:z.string().min(1).max(128),recipientEmail:z.string().trim().email().max(254)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 const user=await tx.user.findUnique({where:{id:userId},select:{emailVerifiedAt:true}});
 if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
 const p=await tx.merchantGiftProduct.findFirst({where:{id:input.productId,kind:'paid_voucher',status:'published',currency:'USD',merchant:{status:'verified',branches:{some:{active:true}},retailFeePolicy:{isNot:null}}},include:{logoArtwork:true,backgroundArtwork:true}});
 if(!p||p.salePriceMinor===null)throw Object.assign(new Error('Voucher unavailable'),{statusCode:400});
 const meta=metadata.parse({type:'retail_voucher',productId:p.id,recipientEmail:input.recipientEmail.toLowerCase(),amountMinor:p.salePriceMinor,snapshot:{title:p.title,terms:p.terms,merchantId:p.merchantId,brandColor:p.brandColor,accentColor:p.accentColor,logoUrl:p.logoArtwork?.url??null,backgroundUrl:p.backgroundArtwork?.url??null}});
 return {userId,amountMinor:meta.amountMinor,currency:'USD' as const,metadata:meta};
 },{isolationLevel:'RepeatableRead'});
}
// Trusted provider evidence only; no public route accepts this argument.
export async function issuePaidRetailVoucher(paymentId:string,evidence:unknown){
 return prisma.$transaction(async tx=>{
 const p=await tx.payment.findUniqueOrThrow({where:{id:paymentId}});
 const meta=metadata.parse(p.metadataJson);
 if(!p.providerReference||!['pending','completed'].includes(p.status)||p.currency!=='USD'||Number(p.amount.mul(100).toString())!==meta.amountMinor)throw new Error('Invalid voucher payment');
 validateGiftPaymentConfirmation({reference:p.providerReference,currency:p.currency,amountMinor:meta.amountMinor},evidence);
 const prior=await tx.retailVoucherEntitlement.findUnique({where:{paymentId}});
 if(prior)return {id:prior.id,status:'issued'};
 const product=await tx.merchantGiftProduct.findUniqueOrThrow({where:{id:meta.productId}});
 if(product.kind!=='paid_voucher'||product.merchantId!==meta.snapshot.merchantId)throw new Error('Voucher product mismatch');
 const updated=await tx.payment.updateMany({where:{id:paymentId,status:{in:['pending','completed']}},data:{status:'completed'}});
 if(updated.count!==1)throw new Error('Payment changed');
 const voucher=await tx.retailVoucherEntitlement.create({data:{productId:meta.productId,paymentId,purchaserId:p.userId,recipientEmail:meta.recipientEmail,kind:'paid_voucher',productSnapshot:meta.snapshot}});
 return {id:voucher.id,status:'issued'};
 },{isolationLevel:'Serializable'});
}


export async function configureRetailCampaign(userId:string,merchantId:string,productId:string,raw:unknown){
 const input=z.object({startsAt:z.string().datetime(),expiresAt:z.string().datetime(),maxClaims:z.number().int().min(1).max(1000000)}).strict().parse(raw);
 const startsAt=new Date(input.startsAt),expiresAt=new Date(input.expiresAt);
 if(expiresAt<=startsAt||expiresAt<=new Date())throw Object.assign(new Error('Invalid campaign window'),{statusCode:400});
 return prisma.$transaction(async tx=>{
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.role!=='owner'||member.merchant.status==='suspended')throw Object.assign(new Error('Access denied'),{statusCode:403});
 const product=await tx.merchantGiftProduct.findFirst({where:{id:productId,merchantId,kind:'promotional_voucher',status:'draft'}});
 if(!product)throw Object.assign(new Error('Draft promotional product required'),{statusCode:409});
 return tx.retailVoucherCampaign.upsert({where:{productId},create:{productId,startsAt,expiresAt,maxClaims:input.maxClaims},update:{startsAt,expiresAt,maxClaims:input.maxClaims}});
 },{isolationLevel:'Serializable'});
}
export async function claimPromotionalRetailVoucher(userId:string,productId:string){
 return prisma.$transaction(async tx=>{
 const user=await tx.user.findUnique({where:{id:userId},select:{email:true,emailVerifiedAt:true}});
 if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
 const prior=await tx.retailVoucherEntitlement.findFirst({where:{productId,purchaserId:userId,kind:'promotional_voucher'}});
 if(prior)return {id:prior.id,status:'claimed'};
 const now=new Date();
 const p=await tx.merchantGiftProduct.findFirst({where:{id:productId,kind:'promotional_voucher',status:'published',merchant:{status:'verified',branches:{some:{active:true}}}},include:{promotionalCampaign:true,logoArtwork:true,backgroundArtwork:true}});
 const c=p?.promotionalCampaign;
 if(!p||!c||c.startsAt>now||c.expiresAt<=now||c.claims>=c.maxClaims)throw Object.assign(new Error('Campaign unavailable'),{statusCode:409});
 const changed=await tx.retailVoucherCampaign.updateMany({where:{productId,claims:{lt:c.maxClaims},startsAt:{lte:now},expiresAt:{gt:now}},data:{claims:{increment:1}}});
 if(changed.count!==1)throw Object.assign(new Error('Campaign unavailable'),{statusCode:409});
 const voucher=await tx.retailVoucherEntitlement.create({data:{productId,purchaserId:userId,recipientEmail:user.email.toLowerCase(),ownerId:userId,kind:'promotional_voucher',productSnapshot:snapshot.parse({title:p.title,terms:p.terms,merchantId:p.merchantId,brandColor:p.brandColor,accentColor:p.accentColor,logoUrl:p.logoArtwork?.url??null,backgroundUrl:p.backgroundArtwork?.url??null})}});
 return {id:voucher.id,status:'claimed'};
 },{isolationLevel:'Serializable'});
}


export async function claimPaidRetailVoucher(userId:string,id:string){
 return prisma.$transaction(async tx=>{
 const user=await tx.user.findUnique({where:{id:userId},select:{email:true,emailVerifiedAt:true}});
 if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
 const voucher=await tx.retailVoucherEntitlement.findFirst({where:{id,kind:'paid_voucher',recipientEmail:user.email.toLowerCase(),payment:{status:'completed'},redeemedAt:null}});
 if(!voucher|| (voucher.ownerId&&voucher.ownerId!==userId))throw Object.assign(new Error('Voucher unavailable'),{statusCode:404});
 if(voucher.ownerId===userId)return {id,status:'claimed'};
 const changed=await tx.retailVoucherEntitlement.updateMany({where:{id,ownerId:null,redeemedAt:null},data:{ownerId:userId}});
 if(changed.count!==1)throw Object.assign(new Error('Voucher claim conflicted'),{statusCode:409});
 return {id,status:'claimed'};
 },{isolationLevel:'Serializable'});
}
export async function listRetailVoucherWallet(userId:string){
 return prisma.$transaction(async tx=>{
 const user=await tx.user.findUnique({where:{id:userId},select:{email:true,emailVerifiedAt:true}});
 if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
 const select={id:true,kind:true,productSnapshot:true,createdAt:true,redeemedAt:true} as const;
 const [owned,unclaimed]=await Promise.all([
 tx.retailVoucherEntitlement.findMany({where:{ownerId:userId},select,orderBy:[{createdAt:'desc'},{id:'desc'}],take:100}),
 tx.retailVoucherEntitlement.findMany({where:{ownerId:null,recipientEmail:user.email.toLowerCase(),kind:'paid_voucher',payment:{status:'completed'},redeemedAt:null},select,orderBy:[{createdAt:'desc'},{id:'desc'}],take:100})
 ]);
 return {owned,unclaimed,redemptionAvailable:false};
 },{isolationLevel:'RepeatableRead'});
}
