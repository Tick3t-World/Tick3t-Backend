import {z} from 'zod';
import prisma from '../lib/prisma';
// Internal sandbox evidence only; never expose this as a client verification endpoint.
export async function verifySandboxPayoutDestination(adminId:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw new Error('Destination verification unavailable');
 const e=z.object({merchantId:z.string().min(1).max(128),provider:z.literal('sandbox'),providerAccountRef:z.string().regex(/^sandbox_[a-zA-Z0-9_-]{16,128}$/),status:z.literal('verified')}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 const admin=await tx.userRole.findUnique({where:{userId:adminId}});
 const merchant=await tx.merchant.findUnique({where:{id:e.merchantId}});
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId:e.merchantId,userId:adminId}}});
 if(admin?.role!=='admin'||merchant?.status!=='verified'||member?.active)throw new Error('Independent verification required');
 const prior=await tx.merchantRetailPayoutDestination.findUnique({where:{merchantId:e.merchantId}});
 if(prior&&(prior.provider!==e.provider||prior.providerAccountRef!==e.providerAccountRef))throw new Error('Destination changes require separate reconciliation');
 await tx.merchantRetailPayoutDestination.upsert({where:{merchantId:e.merchantId},create:{merchantId:e.merchantId,provider:e.provider,providerAccountRef:e.providerAccountRef,verifiedAt:new Date(),verifiedBy:adminId},update:{verifiedAt:new Date(),verifiedBy:adminId}});
 return {merchantId:e.merchantId,verified:true};
 },{isolationLevel:'Serializable'});
}
