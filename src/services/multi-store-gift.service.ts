import {z} from 'zod';
import prisma from '../lib/prisma';
const eligible={status:'verified' as const,branches:{some:{active:true}},giftProducts:{some:{status:'published' as const,kind:'stored_value' as const}}};
export async function listGiftMerchants(raw:unknown){
 const {search,page}=z.object({search:z.string().trim().max(100).optional(),page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(raw);
 const rows=await prisma.merchant.findMany({where:{...eligible,...(search?{displayName:{contains:search,mode:'insensitive'}}:{})},select:{id:true,displayName:true,country:true},orderBy:[{displayName:'asc'},{id:'asc'}],skip:(page-1)*24,take:25});
 return {merchants:rows.slice(0,24),hasMore:rows.length>24};
}
const multiStoreInput=z.object({merchantIds:z.array(z.string().min(1).max(128)).min(1).max(20),amountMinor:z.number().int().min(100).max(100000),currency:z.literal('USD'),recipientEmail:z.string().trim().email().max(254),message:z.string().max(240).optional()}).strict();
export async function quoteMultiStoreGift(raw:unknown){
 const input=multiStoreInput.parse(raw);
 const ids=[...new Set(input.merchantIds)];
 const merchants=await prisma.merchant.findMany({where:{...eligible,id:{in:ids}},select:{id:true,displayName:true,country:true}});
 if(merchants.length!==ids.length)throw Object.assign(new Error('Selected merchant unavailable'),{statusCode:400});
 return {scope:'multi_store',merchants,giftValueMinor:input.amountMinor,currency:input.currency,paymentAvailable:false};
}


// Internal preparation only. A trusted provider adapter must initiate and verify funding.
export async function prepareMultiStoreFunding(userId:string,raw:unknown){
 const input=multiStoreInput.parse(raw);
 return prisma.$transaction(async tx=>{
  const user=await tx.user.findUnique({where:{id:userId},select:{emailVerifiedAt:true}});
  if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
  const merchantIds=[...new Set(input.merchantIds)].sort();
  if(await tx.merchant.count({where:{...eligible,id:{in:merchantIds}}})!==merchantIds.length)throw Object.assign(new Error('Selected merchant unavailable'),{statusCode:400});
  return {userId,amountMinor:input.amountMinor,currency:input.currency,metadata:{type:'gift_card',scope:'multi_store',merchantIds,recipientEmail:input.recipientEmail.toLowerCase(),design:'Signature',...(input.message?{message:input.message}:{})}};
 },{isolationLevel:'RepeatableRead'});
}
