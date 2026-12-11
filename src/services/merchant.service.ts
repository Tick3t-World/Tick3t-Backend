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


// Owners alone manage staff privileges. Invitations will require explicit acceptance
// before this internal operation is invoked by an invitation service.
export async function assignMerchantStaff(ownerId:string,merchantId:string,raw:unknown) {
 const data=z.object({userId:z.string().min(1).max(128),role:z.enum(['manager','cashier']),branchIds:z.array(z.string().min(1).max(128)).min(1).max(100)}).strict().parse(raw);
 const branchIds=[...new Set(data.branchIds)];
 return prisma.$transaction(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}},include:{merchant:true}});
  if(!owner?.active||owner.role!=='owner'||owner.merchant.status==='suspended'||data.userId===ownerId)throw forbidden();
  const user=await tx.user.findUnique({where:{id:data.userId},select:{emailVerifiedAt:true}});
  if(!user?.emailVerifiedAt)throw forbidden();
  const branches=await tx.merchantBranch.count({where:{id:{in:branchIds},merchantId,active:true}});
  if(branches!==branchIds.length)throw forbidden();
  const existing=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:data.userId}}});
  if(existing?.role==='owner')throw forbidden();
  const member=await tx.merchantMember.upsert({where:{merchantId_userId:{merchantId,userId:data.userId}},create:{merchantId,userId:data.userId,role:data.role},update:{role:data.role,active:true}});
  await tx.merchantBranchAssignment.deleteMany({where:{memberId:member.id,merchantId}});
  await tx.merchantBranchAssignment.createMany({data:branchIds.map(branchId=>({memberId:member.id,branchId,merchantId}))});
  return {id:member.id,role:member.role,branchIds};
 },{isolationLevel:'Serializable'});
}

export async function revokeMerchantStaff(ownerId:string,merchantId:string,memberId:string) {
 return prisma.$transaction(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}}});
  if(!owner?.active||owner.role!=='owner')throw forbidden();
  const result=await tx.merchantMember.updateMany({where:{id:memberId,merchantId,role:{not:'owner'}},data:{active:false}});
  if(result.count!==1)throw forbidden();
  await tx.merchantBranchAssignment.deleteMany({where:{memberId,merchantId}});
  return {status:'revoked'};
 },{isolationLevel:'Serializable'});
}
