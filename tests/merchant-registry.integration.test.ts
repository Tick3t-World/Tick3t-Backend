import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { registerMerchant, createMerchantBranch, listMerchantBranches, assignMerchantStaff, revokeMerchantStaff, requireMerchantBranchAccess, changeMerchantStatus, listMerchantStatusHistory } from '../src/services/merchant.service';

test('merchant registration and branch authorization isolate tenants and audit status changes', async () => {
 const users:string[]=[];const merchants:string[]=[];
 try {
  for(const role of ['user','user','user','admin'] as const){
   const u=await prisma.user.create({data:{email:randomUUID()+'@example.test',emailVerifiedAt:new Date(),role:{create:{role}}}});
   users.push(u.id);
  }
  const [owner,other,staff,admin]=users;
  const a=await registerMerchant(owner,{legalName:'Test Merchant A',displayName:'Merchant A',country:'ZW'});merchants.push(a.id);
  const b=await registerMerchant(other,{legalName:'Test Merchant B',displayName:'Merchant B',country:'ZW'});merchants.push(b.id);
  assert.equal(a.status,'pending');
  const branch=await createMerchantBranch(owner,a.id,{name:'Outlet A',address:'Test address A'});
  const branch2=await createMerchantBranch(owner,a.id,{name:'Outlet B',address:'Test address B'});
  const foreign=await createMerchantBranch(other,b.id,{name:'Outlet C',address:'Test address C'});
  await assert.rejects(listMerchantBranches(other,a.id));
  await assert.rejects(assignMerchantStaff(owner,a.id,{userId:staff,role:'manager',branchIds:[foreign.id]}));
  const member=await assignMerchantStaff(owner,a.id,{userId:staff,role:'manager',branchIds:[branch.id]});
  assert.deepEqual((await listMerchantBranches(staff,a.id)).map(x=>x.id),[branch.id]);
  await assert.rejects(createMerchantBranch(staff,a.id,{name:'Forbidden',address:'Test address'}));
  const access=(id:string)=>prisma.$transaction(tx=>requireMerchantBranchAccess(tx,staff,a.id,id));
  await assert.rejects(access(branch.id));
  const approval={status:'verified',expectedStatus:'pending',reason:'Verified test business'};
  await assert.rejects(changeMerchantStatus(owner,a.id,approval));
  await changeMerchantStatus(admin,a.id,approval);
  assert.equal((await access(branch.id)).memberId,member.id);
  await assert.rejects(access(branch2.id));
  await assert.rejects(access(foreign.id));
  await assert.rejects(changeMerchantStatus(admin,a.id,approval));
  await assert.rejects(listMerchantStatusHistory(owner,a.id,{}));
  assert.equal((await listMerchantStatusHistory(admin,a.id,{})).length,1);
  await revokeMerchantStaff(owner,a.id,member.id);
  await assert.rejects(access(branch.id));
 } finally {
  await prisma.merchantStatusAudit.deleteMany({where:{merchantId:{in:merchants}}});
  await prisma.merchantStaffInvitation.deleteMany({where:{merchantId:{in:merchants}}});
  await prisma.merchantBranchAssignment.deleteMany({where:{merchantId:{in:merchants}}});
  await prisma.merchantBranch.deleteMany({where:{merchantId:{in:merchants}}});
  await prisma.merchantMember.deleteMany({where:{merchantId:{in:merchants}}});
  await prisma.merchant.deleteMany({where:{id:{in:merchants}}});
  await prisma.userRole.deleteMany({where:{userId:{in:users}}});
  await prisma.user.deleteMany({where:{id:{in:users}}});
 }
});
