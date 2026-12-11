import { z } from 'zod';
import prisma from '../lib/prisma';
const money=z.number().int().min(100).max(100000);
const color=z.string().regex(/^#[0-9a-fA-F]{6}$/);
const common={title:z.string().trim().min(2).max(100),description:z.string().trim().min(2).max(2000),terms:z.string().trim().min(10).max(4000),brandColor:color,accentColor:color};
export const merchantProductInput=z.discriminatedUnion('kind',[
 z.object({...common,kind:z.literal('stored_value'),faceValueMinor:money,salePriceMinor:money}).strict(),
 z.object({...common,kind:z.literal('paid_voucher'),faceValueMinor:money.optional(),salePriceMinor:money}).strict(),
 z.object({...common,kind:z.literal('promotional_voucher'),faceValueMinor:money.optional(),salePriceMinor:z.literal(0)}).strict(),
]).refine(p=>p.kind!=='stored_value'||p.faceValueMinor===p.salePriceMinor);
const forbidden=()=>Object.assign(new Error('Merchant product access denied'),{statusCode:403});
async function owner(tx:import('@prisma/client').Prisma.TransactionClient,userId:string,merchantId:string){
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.role!=='owner'||member.merchant.status==='suspended')throw forbidden();
 return member.merchant;
}
export async function createMerchantProduct(userId:string,merchantId:string,raw:unknown){
 const data=merchantProductInput.parse(raw);
 return prisma.$transaction(async tx=>{
  await owner(tx,userId,merchantId);
  return tx.merchantGiftProduct.create({data:{...data,merchantId,currency:'USD',status:'draft'}});
 },{isolationLevel:'Serializable'});
}
export async function listMerchantProducts(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{
  await owner(tx,userId,merchantId);
  return tx.merchantGiftProduct.findMany({where:{merchantId},orderBy:[{createdAt:'desc'},{id:'desc'}],take:100});
 },{isolationLevel:'RepeatableRead'});
}
export async function changeMerchantProductStatus(userId:string,merchantId:string,productId:string,raw:unknown){
 const input=z.object({expectedStatus:z.enum(['draft','published']),status:z.enum(['published','archived'])}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
  const merchant=await owner(tx,userId,merchantId);
  if(input.status==='published'&&(merchant.status!=='verified'||input.expectedStatus!=='draft'))throw forbidden();
  if(input.status==='published'&&!await tx.merchantBranch.count({where:{merchantId,active:true}}))throw forbidden();
  const result=await tx.merchantGiftProduct.updateMany({where:{id:productId,merchantId,status:input.expectedStatus},data:{status:input.status}});
  if(result.count!==1)throw Object.assign(new Error('Product unavailable or changed'),{statusCode:409});
  return {id:productId,status:input.status,purchaseAvailable:false};
 },{isolationLevel:'Serializable'});
}


export async function editMerchantProduct(userId:string,merchantId:string,productId:string,raw:unknown){
 const data=merchantProductInput.parse(raw);
 return prisma.$transaction(async tx=>{
  await owner(tx,userId,merchantId);
  const result=await tx.merchantGiftProduct.updateMany({where:{id:productId,merchantId,status:'draft'},data:{...data,faceValueMinor:data.faceValueMinor??null}});
  if(result.count!==1)throw Object.assign(new Error('Draft unavailable'),{statusCode:409});
  return tx.merchantGiftProduct.findUniqueOrThrow({where:{id:productId}});
 },{isolationLevel:'Serializable'});
}
export async function duplicateMerchantProduct(userId:string,merchantId:string,productId:string){
 return prisma.$transaction(async tx=>{
  await owner(tx,userId,merchantId);
  const source=await tx.merchantGiftProduct.findFirst({where:{id:productId,merchantId}});
  if(!source)throw forbidden();
  const {kind,title,description,terms,brandColor,accentColor,currency,faceValueMinor,salePriceMinor}=source;
  return tx.merchantGiftProduct.create({data:{merchantId,kind,title:('Copy of '+title).slice(0,100),description,terms,brandColor,accentColor,currency,faceValueMinor,salePriceMinor,status:'draft'}});
 },{isolationLevel:'Serializable'});
}
