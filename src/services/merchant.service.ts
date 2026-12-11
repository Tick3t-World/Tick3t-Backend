import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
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
async function serializable<T>(operation:(tx:Prisma.TransactionClient)=>Promise<T>, _options?:{isolationLevel:'Serializable'}):Promise<T> {
 for(let attempt=0;;attempt++){
  try{return await prisma.$transaction(operation,{isolationLevel:'Serializable'});}
  catch(error){if(!(error instanceof Prisma.PrismaClientKnownRequestError)||error.code!=='P2034'||attempt>=3)throw error;await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)+Math.floor(Math.random()*30)));}
 }
}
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
 return serializable(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
  if(!member?.active || member.role==='cashier' || member.merchant.status==='suspended') throw forbidden();
  return tx.merchantBranch.findMany({where:{merchantId,...(member.role==='owner'?{}:{staffAssignments:{some:{memberId:member.id,merchantId}}})},orderBy:{createdAt:'desc'},take:100});
 },{isolationLevel:'Serializable'});
}

export async function createMerchantBranch(userId:string,merchantId:string,raw:unknown) {
 const data=branchInput.parse(raw);
 return serializable(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
  if(!member?.active || member.role!=='owner' || member.merchant.status==='suspended') throw forbidden();
  return tx.merchantBranch.create({data:{...data,merchantId}});
 },{isolationLevel:'Serializable'});
}


// Owners alone manage staff privileges. Invitations will require explicit acceptance
// before this internal operation is invoked by an invitation service.
export async function assignMerchantStaff(ownerId:string,merchantId:string,raw:unknown) {
 const data=z.object({userId:z.string().min(1).max(128),role:z.enum(['manager','cashier']),branchIds:z.array(z.string().min(1).max(128)).min(1).max(100)}).strict().parse(raw);
 const branchIds=[...new Set(data.branchIds)];
 return serializable(async tx=>{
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
 return serializable(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}}});
  if(!owner?.active||owner.role!=='owner')throw forbidden();
  const result=await tx.merchantMember.updateMany({where:{id:memberId,merchantId,role:{not:'owner'}},data:{active:false}});
  if(result.count!==1)throw forbidden();
  await tx.merchantBranchAssignment.deleteMany({where:{memberId,merchantId}});
  return {status:'revoked'};
 },{isolationLevel:'Serializable'});
}


export async function inviteMerchantStaff(ownerId:string,merchantId:string,raw:unknown) {
 const data=z.object({email:z.string().trim().email().max(254),role:z.enum(['manager','cashier']),branchIds:z.array(z.string().min(1).max(128)).min(1).max(100)}).strict().parse(raw);
 const email=data.email.toLowerCase(),branchIds=[...new Set(data.branchIds)];
 const token=randomBytes(32).toString('hex');
 const invite=await serializable(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}},include:{merchant:true,user:true}});
  if(!owner?.active||owner.role!=='owner'||owner.merchant.status==='suspended'||owner.user.email.toLowerCase()===email)throw forbidden();
  if(await tx.merchantBranch.count({where:{merchantId,id:{in:branchIds},active:true}})!==branchIds.length)throw forbidden();
  await tx.merchantStaffInvitation.updateMany({where:{merchantId,email,acceptedAt:null,revokedAt:null},data:{revokedAt:new Date()}});
  return tx.merchantStaffInvitation.create({data:{merchantId,invitedBy:ownerId,email,role:data.role,branchIds,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+48*3600000)},select:{id:true,expiresAt:true}});
 },{isolationLevel:'Serializable'});
 let notificationSubmitted=false;
 try {
  const { sendEmail } = await import('../lib/email');
  await sendEmail({to:email,subject:'Tick3t merchant staff invitation',text:'You have been invited to join a merchant as '+data.role+'. Sign in to Tick3t with this verified email and enter the invitation code below. It expires in 48 hours.\n\n'+token,html:'<p>You have been invited to join a Tick3t merchant as '+data.role+'. Sign in with this verified email and enter the invitation code below. It expires in 48 hours.</p><p style="overflow-wrap:anywhere">'+token+'</p>'});
  notificationSubmitted=true;
 } catch {
  // The owner can distribute the recipient-bound token manually.
 }
 return {...invite,token,notificationSubmitted};
}

export async function acceptMerchantInvitation(userId:string,raw:unknown) {
 const token=z.string().regex(/^[a-f0-9]{64}$/).parse(raw);
 return serializable(async tx=>{
  const now=new Date();
  const invite=await tx.merchantStaffInvitation.findUnique({where:{tokenHash:createHash('sha256').update(token).digest('hex')},include:{merchant:true}});
  const user=await tx.user.findUnique({where:{id:userId},select:{email:true,emailVerifiedAt:true}});
  if(!invite||!user?.emailVerifiedAt||user.email.toLowerCase()!==invite.email||invite.acceptedAt||invite.revokedAt||invite.expiresAt<=now||invite.role==='owner'||invite.merchant.status==='suspended')throw forbidden();
  const merchantId=invite.merchantId;
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:invite.invitedBy}}});
  if(!owner?.active||owner.role!=='owner')throw forbidden();
  if(await tx.merchantBranch.count({where:{merchantId,id:{in:invite.branchIds},active:true}})!==invite.branchIds.length)throw forbidden();
  const existing=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}}});
  if(existing?.role==='owner')throw forbidden();
  const consumed=await tx.merchantStaffInvitation.updateMany({where:{id:invite.id,acceptedAt:null,revokedAt:null,expiresAt:{gt:now}},data:{acceptedAt:now}});
  if(consumed.count!==1)throw forbidden();
  const member=await tx.merchantMember.upsert({where:{merchantId_userId:{merchantId,userId}},create:{merchantId,userId,role:invite.role},update:{role:invite.role,active:true}});
  await tx.merchantBranchAssignment.deleteMany({where:{memberId:member.id,merchantId}});
  await tx.merchantBranchAssignment.createMany({data:invite.branchIds.map(branchId=>({memberId:member.id,branchId,merchantId}))});
  return {merchantId,role:member.role,status:'accepted'};
 },{isolationLevel:'Serializable'});
}

export async function revokeMerchantInvitation(ownerId:string,merchantId:string,inviteId:string) {
 return serializable(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}}});
  if(!owner?.active||owner.role!=='owner')throw forbidden();
  const result=await tx.merchantStaffInvitation.updateMany({where:{id:inviteId,merchantId,acceptedAt:null,revokedAt:null},data:{revokedAt:new Date()}});
  if(result.count!==1)throw forbidden();
  return {status:'revoked'};
 },{isolationLevel:'Serializable'});
}


export async function listMerchantsForAdmin(adminId:string,raw:unknown) {
 const input=z.object({status:z.enum(['pending','verified','suspended']).optional(),page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(raw);
 return serializable(async tx=>{
  const admin=await tx.userRole.findUnique({where:{userId:adminId}});
  if(admin?.role!=='admin')throw forbidden();
  return tx.merchant.findMany({where:{status:input.status},skip:(input.page-1)*50,take:50,orderBy:[{createdAt:'desc'},{id:'asc'}],include:{_count:{select:{branches:true,members:true}}}});
 });
}

export async function changeMerchantStatus(adminId:string,merchantId:string,raw:unknown) {
 const input=z.object({status:z.enum(['verified','suspended','pending']),expectedStatus:z.enum(['verified','suspended','pending']),reason:z.string().trim().min(10).max(1000)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
  const admin=await tx.userRole.findUnique({where:{userId:adminId}});
  if(admin?.role!=='admin')throw forbidden();
  const changed=await tx.merchant.updateMany({where:{id:merchantId,status:input.expectedStatus},data:{status:input.status}});
  if(changed.count!==1)throw Object.assign(new Error('Merchant status changed or unavailable'),{statusCode:409});
  await tx.merchantStatusAudit.create({data:{merchantId,actorId:adminId,previousStatus:input.expectedStatus,newStatus:input.status,reason:input.reason}});
  if(input.status==='suspended')await tx.merchantStaffInvitation.updateMany({where:{merchantId,acceptedAt:null,revokedAt:null},data:{revokedAt:new Date()}});
  return {id:merchantId,status:input.status};
 },{isolationLevel:'Serializable'});
}


// Use inside the same transaction as any future monetary redemption.
export async function requireMerchantBranchAccess(tx: import('@prisma/client').Prisma.TransactionClient,userId:string,merchantId:string,branchId:string) {
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.merchant.status!=='verified')throw forbidden();
 const branch=await tx.merchantBranch.findFirst({where:{id:branchId,merchantId,active:true,...(member.role==='owner'?{}:{staffAssignments:{some:{memberId:member.id,merchantId}}})}});
 if(!branch)throw forbidden();
 return {memberId:member.id,role:member.role,merchantId,branchId};
}


export async function listMerchantStatusHistory(adminId:string,merchantId:string,raw:unknown) {
 const {page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
  const admin=await tx.userRole.findUnique({where:{userId:adminId}});
  if(admin?.role!=='admin')throw forbidden();
  const merchant=await tx.merchant.findUnique({where:{id:merchantId},select:{id:true}});
  if(!merchant)throw Object.assign(new Error('Merchant not found'),{statusCode:404});
  return tx.merchantStatusAudit.findMany({where:{merchantId},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*50,take:50});
 },{isolationLevel:'RepeatableRead'});
}


export async function listMerchantStaff(ownerId:string,merchantId:string) {
 return prisma.$transaction(async tx=>{
  const owner=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId:ownerId}}});
  if(!owner?.active||owner.role!=='owner')throw forbidden();
  const members=await tx.merchantMember.findMany({where:{merchantId},orderBy:{id:'asc'},take:100,select:{id:true,role:true,active:true,user:{select:{email:true}},branchAssignments:{select:{branch:{select:{id:true,name:true}}}}}});
  const invitations=await tx.merchantStaffInvitation.findMany({where:{merchantId,acceptedAt:null,revokedAt:null,expiresAt:{gt:new Date()}},orderBy:{createdAt:'desc'},take:100,select:{id:true,email:true,role:true,expiresAt:true}});
  return {members,invitations};
 },{isolationLevel:'RepeatableRead'});
}


export async function listRetailStaffOutlets(userId:string){
 return prisma.merchantBranch.findMany({where:{active:true,merchant:{status:'verified',members:{some:{userId,active:true}},retailFeePolicy:{isNot:null}},OR:[{merchant:{members:{some:{userId,active:true,role:'owner'}}}},{staffAssignments:{some:{member:{userId,active:true}}}}]},select:{id:true,name:true,merchant:{select:{id:true,displayName:true}}},orderBy:[{name:'asc'},{id:'asc'}],take:100});
}
