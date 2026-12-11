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
   const card=await tx.giftCard.findFirst({where:{id:claims.giftId,ownerId:claims.sub,scope:'multi_store',currency:'USD',balanceMinor:{gte:data.amountMinor},revokedAt:null,OR:[{expiresAt:null},{expiresAt:{gt:now}}],merchantRestrictions:{some:{merchantId:data.merchantId}}},select:{id:true}});
   if(!card)throw denied();
   return tx.retailGiftRedemption.create({data:{presentationId:claims.jti,giftCardId:card.id,merchantId:data.merchantId,branchId:data.branchId,customerId:claims.sub,cashierId,amountMinor:data.amountMinor,currency:'USD',expiresAt:new Date(now.getTime()+120000)},select:{id:true,status:true,amountMinor:true,currency:true,expiresAt:true}});
  },{isolationLevel:'Serializable'});
 }catch(error){
  if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))throw Object.assign(new Error('Presentation already used or transaction conflicted; request a new code'),{statusCode:409});
  throw error;
 }
}
