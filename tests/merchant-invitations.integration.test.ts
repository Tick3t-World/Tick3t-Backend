import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { registerMerchant, createMerchantBranch, acceptMerchantInvitation, revokeMerchantInvitation, changeMerchantStatus } from '../src/services/merchant.service';

test('merchant invitations reject wrong recipients, expired and revoked codes and replay', async () => {
 const users:string[]=[];let merchantId:string|undefined;
 try {
  for(const role of ['user','user','user','admin'] as const){
   const u=await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date(),role:{create:{role}}}});
   users.push(u.id);
  }
  const [owner,recipient,other,admin]=users;
  const merchant=await registerMerchant(owner,{legalName:'Invitation Test',displayName:'Invitation Test',country:'ZW'});merchantId=merchant.id;
  const branch=await createMerchantBranch(owner,merchant.id,{name:'Test outlet',address:'Test address'});
  const user=await prisma.user.findUniqueOrThrow({where:{id:recipient}});
  async function fixture(expiresAt:Date){
   const token=randomBytes(32).toString('hex');
   const invitation=await prisma.merchantStaffInvitation.create({data:{merchantId:merchant.id,invitedBy:owner,email:user.email,role:'cashier',branchIds:[branch.id],tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt}});
   return {token,id:invitation.id};
  }
  const expired=await fixture(new Date(Date.now()-1000));
  await assert.rejects(acceptMerchantInvitation(recipient,expired.token));
  const revoked=await fixture(new Date(Date.now()+60000));
  await revokeMerchantInvitation(owner,merchant.id,revoked.id);
  await assert.rejects(acceptMerchantInvitation(recipient,revoked.token));
  const valid=await fixture(new Date(Date.now()+60000));
  await assert.rejects(acceptMerchantInvitation(other,valid.token));
  assert.equal(await prisma.merchantMember.count({where:{merchantId:merchant.id,userId:recipient}}),0);
  const outcomes=await Promise.allSettled([acceptMerchantInvitation(recipient,valid.token),acceptMerchantInvitation(recipient,valid.token)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(await prisma.merchantMember.count({where:{merchantId:merchant.id,userId:recipient}}),1);
  assert.equal(await prisma.merchantBranchAssignment.count({where:{merchantId:merchant.id,branchId:branch.id}}),1);
  await assert.rejects(acceptMerchantInvitation(recipient,valid.token));
  const pending=await fixture(new Date(Date.now()+60000));
  await changeMerchantStatus(admin,merchant.id,{status:'suspended',expectedStatus:'pending',reason:'Test suspension decision'});
  assert.ok((await prisma.merchantStaffInvitation.findUniqueOrThrow({where:{id:pending.id}})).revokedAt);
  await assert.rejects(acceptMerchantInvitation(recipient,pending.token));
 } finally {
  if(merchantId){
   await prisma.merchantStatusAudit.deleteMany({where:{merchantId}});
   await prisma.merchantStaffInvitation.deleteMany({where:{merchantId}});
   await prisma.merchantBranchAssignment.deleteMany({where:{merchantId}});
   await prisma.merchantBranch.deleteMany({where:{merchantId}});
   await prisma.merchantMember.deleteMany({where:{merchantId}});
   await prisma.merchant.delete({where:{id:merchantId}});
  }
  await prisma.userRole.deleteMany({where:{userId:{in:users}}});
  await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
