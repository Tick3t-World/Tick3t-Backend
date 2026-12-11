import {z} from 'zod';
import {Prisma} from '@prisma/client';
import prisma from '../lib/prisma';
const denied=()=>Object.assign(new Error('Merchant payout unavailable'),{statusCode:403});
async function balance(tx:Prisma.TransactionClient,merchantId:string){
 const gifts=await tx.retailSettlementCredit.aggregate({where:{currency:'USD',redemption:{merchantId,status:'completed'}},_sum:{netMinor:true}});
 const vouchers=await tx.retailVoucherUse.aggregate({where:{merchantId,currency:'USD'},_sum:{netMinor:true}});
 const payouts=await tx.merchantRetailPayout.aggregate({where:{merchantId,currency:'USD',status:{in:['pending','approved','paid']}},_sum:{amountMinor:true}});
 const earnedMinor=(gifts._sum.netMinor??0)+(vouchers._sum.netMinor??0);
 const committedMinor=payouts._sum.amountMinor??0;
 return {earnedMinor,committedMinor,availableMinor:earnedMinor-committedMinor,currency:'USD'};
}
async function requireOwner(tx:Prisma.TransactionClient,userId:string,merchantId:string){
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.role!=='owner'||member.merchant.status!=='verified')throw denied();
}
export async function getRetailPayoutBalance(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{await requireOwner(tx,userId,merchantId);return {...await balance(tx,merchantId),payoutAvailable:false};},{isolationLevel:'RepeatableRead'});
}
export async function requestRetailPayout(userId:string,merchantId:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw denied();
 const data=z.object({amountMinor:z.number().int().min(1).max(2147483647),requestKey:z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 await requireOwner(tx,userId,merchantId);
 const prior=await tx.merchantRetailPayout.findUnique({where:{merchantId_requestKey:{merchantId,requestKey:data.requestKey}}});
 if(prior){if(prior.amountMinor!==data.amountMinor||prior.requestedBy!==userId)throw Object.assign(new Error('Request key conflict'),{statusCode:409});return prior;}
 const funds=await balance(tx,merchantId);
 if(!Number.isSafeInteger(funds.availableMinor)||funds.availableMinor<data.amountMinor)throw Object.assign(new Error('Insufficient accounting balance'),{statusCode:409});
 return tx.merchantRetailPayout.create({data:{merchantId,requestedBy:userId,requestKey:data.requestKey,amountMinor:data.amountMinor,currency:'USD'}});
 },{isolationLevel:'Serializable'});
}
