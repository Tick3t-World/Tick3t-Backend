import {z} from 'zod';
import prisma from '../lib/prisma';
export async function manageRetailFundingHold(adminId:string,paymentId:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw Object.assign(new Error('Hold management unavailable'),{statusCode:503});
 const input=z.object({action:z.enum(['hold','release']),reason:z.string().trim().min(10).max(1000)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 const admin=await tx.userRole.findUnique({where:{userId:adminId}});
 if(admin?.role!=='admin')throw Object.assign(new Error('Access denied'),{statusCode:403});
 const payment=await tx.payment.findFirst({where:{id:paymentId,OR:[{giftCard:{isNot:null}},{retailVoucher:{isNot:null}},{giftCheckoutKey:{isNot:null}}]}});
 if(!payment)throw Object.assign(new Error('Retail payment unavailable'),{statusCode:404});
 const prior=await tx.retailFundingHold.findUnique({where:{paymentId}});
 if(input.action==='hold'){
 if(prior&&!prior.releasedAt)return {paymentId,held:true};
 await tx.retailFundingHold.upsert({where:{paymentId},create:{paymentId,reason:input.reason},update:{reason:input.reason,createdAt:new Date(),releasedAt:null}});
 }else{
 if(payment.status!=='completed'||!prior||prior.releasedAt)throw Object.assign(new Error('Hold cannot be released'),{statusCode:409});
 await tx.retailFundingHold.update({where:{paymentId},data:{releasedAt:new Date()}});
 }
 return {paymentId,held:input.action==='hold'};
 },{isolationLevel:'Serializable'});
}
