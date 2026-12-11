import {balance,requireVerifiedDestination} from './merchant-retail-payout.service';
import {z} from 'zod';
import prisma from '../lib/prisma';
const evidenceSchema=z.object({payoutId:z.string().min(1),merchantId:z.string().min(1),reference:z.string().min(1).max(256),providerAccountRef:z.string().min(1).max(256),amountMinor:z.number().int().positive(),currency:z.literal('USD'),status:z.literal('settled')}).strict();
// Internal sandbox adapter only. No HTTP endpoint accepts settlement evidence.
// Production requires authenticated provider evidence and verified payout destination.
export async function confirmSandboxRetailPayout(raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw Object.assign(new Error('Settlement unavailable'),{statusCode:503});
 const e=evidenceSchema.parse(raw);
 return prisma.$transaction(async tx=>{
 const p=await tx.merchantRetailPayout.findUniqueOrThrow({where:{id:e.payoutId}});
 if(p.merchantId!==e.merchantId||p.amountMinor!==e.amountMinor||p.currency!==e.currency)throw new Error('Settlement mismatch');
 if(p.status==='paid'){if(p.providerReference!==e.reference)throw new Error('Settlement reference mismatch');return {id:p.id,status:'paid'};}
 if(p.status!=='approved'||!p.reviewedBy||p.reviewedBy===p.requestedBy)throw new Error('Independent approval required');
 const destination=await requireVerifiedDestination(tx,p.merchantId);
 if(destination.providerAccountRef!==e.providerAccountRef)throw new Error('Settlement destination mismatch');
 const merchant=await tx.merchant.findUnique({where:{id:p.merchantId}});if(merchant?.status!=='verified')throw new Error('Merchant unavailable');
 const funds=await balance(tx,p.merchantId);
 if(!Number.isSafeInteger(funds.availableMinor)||funds.availableMinor<0)throw new Error('Settlement shortfall requires reconciliation');
 const updated=await tx.merchantRetailPayout.updateMany({where:{id:p.id,status:'approved',providerReference:null},data:{status:'paid',providerReference:e.reference}});
 if(updated.count!==1)throw new Error('Settlement conflict');
 return {id:p.id,status:'paid'};
 },{isolationLevel:'Serializable'});
}
