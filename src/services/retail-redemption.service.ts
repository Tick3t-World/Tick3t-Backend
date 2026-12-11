import { calculateRetailFee } from './merchant-fee.service';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { verifyRetailGiftToken } from './retail-gift-token.service';
import { requireMerchantBranchAccess } from './merchant.service';

const denied=()=>Object.assign(new Error('Retail redemption unavailable'),{statusCode:403});
const input=z.object({token:z.string().min(1).max(2048),merchantId:z.string().min(1).max(128),branchId:z.string().min(1).max(128),amountMinor:z.number().int().min(1).max(100000)}).strict();
export async function requestRetailRedemption(cashierId:string,raw:unknown){
 const data=input.parse(raw);
 const claims=verifyRetailGiftToken(data.token);
 if(claims.sub===cashierId)throw denied();
 try {
  return await prisma.$transaction(async tx=>{
   await requireMerchantBranchAccess(tx,cashierId,data.merchantId,data.branchId);
   const now=new Date();
   if(claims.exp*1000<=now.getTime())throw denied();
   const card=await tx.giftCard.findFirst({where:{id:claims.giftId,ownerId:claims.sub,scope:'multi_store',currency:'USD',balanceMinor:{gte:data.amountMinor},payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]},revokedAt:null,OR:[{expiresAt:null},{expiresAt:{gt:now}}],merchantRestrictions:{some:{merchantId:data.merchantId}}},select:{id:true}});
   if(!card)throw denied();
   return tx.retailGiftRedemption.create({data:{presentationId:claims.jti,giftCardId:card.id,merchantId:data.merchantId,branchId:data.branchId,customerId:claims.sub,cashierId,amountMinor:data.amountMinor,currency:'USD',expiresAt:new Date(now.getTime()+120000)},select:{id:true,status:true,amountMinor:true,currency:true,expiresAt:true}});
  },{isolationLevel:'Serializable'});
 }catch(error){
  if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))throw Object.assign(new Error('Presentation already used or transaction conflicted; request a new code'),{statusCode:409});
  throw error;
 }
}


export async function listPendingRetailRedemptions(customerId:string){
 return prisma.retailGiftRedemption.findMany({where:{customerId,status:'pending',expiresAt:{gt:new Date()}},select:{id:true,amountMinor:true,currency:true,expiresAt:true,giftCardId:true,branch:{select:{name:true,merchant:{select:{displayName:true}}}}},orderBy:{createdAt:'desc'},take:50});
}

export async function declineRetailRedemption(customerId:string,id:string){
 const result=await prisma.retailGiftRedemption.updateMany({where:{id,customerId,status:'pending'},data:{status:'cancelled'}});
 if(result.count!==1)throw denied();
 return {id,status:'cancelled'};
}

// Internal only until merchant settlement accounting and release gates are implemented.
export async function approveRetailRedemption(customerId:string,id:string){
 return prisma.$transaction(async tx=>{
  const request=await tx.retailGiftRedemption.findFirst({where:{id,customerId}});
  if(!request)throw denied();
  if(request.status==='completed'){
   const credit=await tx.retailSettlementCredit.findUnique({where:{redemptionId:id}});
   if(!credit)throw new Error('Completed redemption missing settlement credit');
   return {id,status:'completed',amountMinor:request.amountMinor,currency:request.currency};
  }
  const now=new Date();
  if(request.status!=='pending'||request.expiresAt<=now||request.currency!=='USD'||request.amountMinor<1||request.amountMinor>100000)throw denied();
  await requireMerchantBranchAccess(tx,request.cashierId,request.merchantId,request.branchId);
  const changed=await tx.retailGiftRedemption.updateMany({where:{id,customerId,status:'pending',expiresAt:{gt:now}},data:{status:'completed',completedAt:now}});
  if(changed.count!==1)throw denied();
  const debited=await tx.giftCard.updateMany({where:{id:request.giftCardId,ownerId:customerId,scope:'multi_store',currency:request.currency,balanceMinor:{gte:request.amountMinor},payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]},revokedAt:null,OR:[{expiresAt:null},{expiresAt:{gt:now}}],merchantRestrictions:{some:{merchantId:request.merchantId}}},data:{balanceMinor:{decrement:request.amountMinor}}});
  if(debited.count!==1)throw denied();
  await tx.giftCardEntry.create({data:{giftCardId:request.giftCardId,operationKey:'retail:'+id,deltaMinor:-request.amountMinor,kind:'retail_spend'}});
  const policy=await tx.merchantRetailFeePolicy.findUnique({where:{merchantId:request.merchantId}});
  if(!policy)throw Object.assign(new Error('Merchant commission policy not configured'),{statusCode:409});
  const amounts=calculateRetailFee(request.amountMinor,policy.basisPoints);
  await tx.retailSettlementCredit.create({data:{redemptionId:id,...amounts,currency:request.currency}});
  return {id,status:'completed',amountMinor:request.amountMinor,currency:request.currency};
 },{isolationLevel:'Serializable'});
}


export async function getRetailRequestStatus(cashierId:string,id:string){
 return prisma.$transaction(async tx=>{
  const request=await tx.retailGiftRedemption.findFirst({where:{id,cashierId}});
  if(!request)throw denied();
  await requireMerchantBranchAccess(tx,cashierId,request.merchantId,request.branchId);
  return {id:request.id,status:request.status==='pending'&&request.expiresAt<=new Date()?'expired':request.status,amountMinor:request.amountMinor,currency:request.currency,expiresAt:request.expiresAt,completedAt:request.completedAt};
 },{isolationLevel:'RepeatableRead'});
}


// Read-only preview: never consumes a presentation or reserves funds.
export async function previewRetailRedemption(cashierId:string,raw:unknown){
 const data=input.parse(raw);
 const claims=verifyRetailGiftToken(data.token);
 if(claims.sub===cashierId)throw denied();
 return prisma.$transaction(async tx=>{
  await requireMerchantBranchAccess(tx,cashierId,data.merchantId,data.branchId);
  const now=new Date();
  if(claims.exp*1000<=now.getTime())throw denied();
  if(await tx.retailGiftRedemption.findUnique({where:{presentationId:claims.jti},select:{id:true}}))throw denied();
  const card=await tx.giftCard.findFirst({where:{id:claims.giftId,ownerId:claims.sub,scope:'multi_store',currency:'USD',balanceMinor:{gte:data.amountMinor},payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]},revokedAt:null,OR:[{expiresAt:null},{expiresAt:{gt:now}}],merchantRestrictions:{some:{merchantId:data.merchantId}}},select:{id:true}});
  if(!card||!await tx.merchantRetailFeePolicy.findUnique({where:{merchantId:data.merchantId}}))throw denied();
  return {eligible:true,amountMinor:data.amountMinor,currency:'USD',paymentAvailable:false};
 },{isolationLevel:'RepeatableRead'});
}
