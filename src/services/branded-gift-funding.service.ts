import {z} from 'zod';
import prisma from '../lib/prisma';
export async function prepareBrandedGiftFunding(userId:string,raw:unknown){
 const input=z.object({productId:z.string().min(1).max(128),recipientEmail:z.string().trim().email().max(254),message:z.string().max(240).optional()}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
  const user=await tx.user.findUnique({where:{id:userId},select:{emailVerifiedAt:true}});
  if(!user?.emailVerifiedAt)throw Object.assign(new Error('Verified account required'),{statusCode:403});
  const product=await tx.merchantGiftProduct.findFirst({where:{id:input.productId,kind:'stored_value',status:'published',currency:'USD',merchant:{status:'verified',branches:{some:{active:true}},retailFeePolicy:{isNot:null}}},include:{logoArtwork:{select:{url:true}},backgroundArtwork:{select:{url:true}}}});
  if(!product||product.faceValueMinor===null||product.salePriceMinor!==product.faceValueMinor||product.faceValueMinor<100||product.faceValueMinor>100000)throw Object.assign(new Error('Product unavailable'),{statusCode:400});
  return {userId,amountMinor:product.faceValueMinor,currency:'USD' as const,metadata:{type:'gift_card',scope:'multi_store',merchantIds:[product.merchantId],recipientEmail:input.recipientEmail.toLowerCase(),design:'Signature',...(input.message?{message:input.message}:{}),brandedProduct:{id:product.id,title:product.title,terms:product.terms,brandColor:product.brandColor,accentColor:product.accentColor,logoUrl:product.logoArtwork?.url??null,backgroundUrl:product.backgroundArtwork?.url??null}}};
 },{isolationLevel:'RepeatableRead'});
}
