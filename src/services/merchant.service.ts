import { z } from 'zod';
import prisma from '../lib/prisma';

const registration = z.object({
 legalName: z.string().trim().min(2).max(200),
 displayName: z.string().trim().min(2).max(100),
 country: z.string().regex(/^[A-Z]{2}$/),
}).strict();
const branchInput = z.object({
 name: z.string().trim().min(2).max(100),
 address: z.string().trim().min(5).max(500),
}).strict();
const forbidden = () => Object.assign(new Error('Merchant access denied'), { statusCode: 403 });

export async function registerMerchant(userId: string, raw: unknown) {
 const data = registration.parse(raw);
 return prisma.$transaction(async tx => {
  const user = await tx.user.findUnique({where:{id:userId},select:{emailVerifiedAt:true}});
  if (!user?.emailVerifiedAt) throw forbidden();
  return tx.merchant.create({data:{...data,status:'pending',members:{create:{userId,role:'owner'}}}});
 });
}

export async function listMyMerchants(userId: string) {
 return prisma.merchantMember.findMany({
  where:{userId,active:true},
  select:{role:true,merchant:{select:{id:true,displayName:true,country:true,status:true}}},
  orderBy:{merchantId:'asc'},take:100,
 });
}

export async function listMerchantBranches(userId:string,merchantId:string) {
 return prisma.$transaction(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
  if(!member?.active || member.role==='cashier' || member.merchant.status==='suspended') throw forbidden();
  return tx.merchantBranch.findMany({where:{merchantId},orderBy:{createdAt:'desc'},take:100});
 },{isolationLevel:'Serializable'});
}

export async function createMerchantBranch(userId:string,merchantId:string,raw:unknown) {
 const data=branchInput.parse(raw);
 return prisma.$transaction(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
  if(!member?.active || member.role==='cashier' || member.merchant.status==='suspended') throw forbidden();
  return tx.merchantBranch.create({data:{...data,merchantId}});
 },{isolationLevel:'Serializable'});
}
