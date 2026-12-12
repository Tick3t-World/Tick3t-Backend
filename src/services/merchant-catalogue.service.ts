import { z } from 'zod';
import prisma from '../lib/prisma';

export async function listRetailGiftProducts(raw:unknown){
 const input=z.object({category:z.enum(['events','dining','shopping','wellness','travel','other']).optional(),kind:z.enum(['stored_value','paid_voucher','promotional_voucher']).optional(),search:z.string().trim().max(100).optional(),page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(raw);
 const products=await prisma.merchantGiftProduct.findMany({
  where:{status:'published',kind:input.kind,category:input.category,merchant:{status:'verified',branches:{some:{active:true}}},...(input.search?{OR:[{title:{contains:input.search,mode:'insensitive'}},{merchant:{displayName:{contains:input.search,mode:'insensitive'}}}]}:{})},
  select:{id:true,kind:true,category:true,title:true,description:true,terms:true,brandColor:true,accentColor:true,currency:true,faceValueMinor:true,salePriceMinor:true,logoArtwork:{select:{url:true}},backgroundArtwork:{select:{url:true}},merchant:{select:{id:true,displayName:true,country:true}}},
  orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(input.page-1)*24,take:25,
 });
 return {products:products.slice(0,24).map(product=>({...product,purchaseAvailable:false})),page:input.page,hasMore:products.length>24};
}
