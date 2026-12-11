import {z} from 'zod';
import prisma from '../lib/prisma';
import {requireMerchantBranchAccess} from './merchant.service';
import {verifyRetailVoucherToken} from './retail-voucher-token.service';
import {calculateRetailFee} from './merchant-fee.service';
const denied=()=>Object.assign(new Error('Voucher redemption unavailable'),{statusCode:403});
const input=z.object({token:z.string().min(1).max(2048),merchantId:z.string().min(1).max(128),branchId:z.string().min(1).max(128),cashierId:z.string().min(1).max(128)}).strict();
// Internal only. Customer identity must come from an authenticated approval,
// and cashier identity must come from a separately authenticated request.
export async function redeemRetailVoucher(customerId:string,authenticatedCashierId:string,raw:unknown){
 const data=input.parse(raw);
 const claims=verifyRetailVoucherToken(data.token);
 if(claims.sub!==customerId||data.cashierId!==authenticatedCashierId||customerId===authenticatedCashierId)throw denied();
 return prisma.$transaction(async tx=>{
  await requireMerchantBranchAccess(tx,authenticatedCashierId,data.merchantId,data.branchId);
  const now=new Date();
  if(claims.exp*1000<=now.getTime())throw denied();
  const voucher=await tx.retailVoucherEntitlement.findFirst({where:{id:claims.voucherId,ownerId:customerId,redeemedAt:null,product:{merchantId:data.merchantId,merchant:{status:'verified'}}},include:{payment:{include:{retailFundingHold:true}}}});
  if(!voucher)throw denied();
  let amounts={grossMinor:0,feeMinor:0,netMinor:0};
  if(voucher.kind==='paid_voucher'){
   if(!voucher.payment||voucher.payment.status!=='completed'||voucher.payment.currency!=='USD'||(voucher.payment.retailFundingHold&&!voucher.payment.retailFundingHold.releasedAt))throw denied();
   const policy=await tx.merchantRetailFeePolicy.findUnique({where:{merchantId:data.merchantId}});
   if(!policy)throw denied();
   amounts=calculateRetailFee(Number(voucher.payment.amount.mul(100).toString()),policy.basisPoints);
  }else if(voucher.kind!=='promotional_voucher'||voucher.paymentId!==null)throw denied();
  const changed=await tx.retailVoucherEntitlement.updateMany({where:{id:voucher.id,ownerId:customerId,redeemedAt:null},data:{redeemedAt:now}});
  if(changed.count!==1)throw denied();
  return tx.retailVoucherUse.create({data:{voucherId:voucher.id,presentationId:claims.jti,merchantId:data.merchantId,branchId:data.branchId,cashierId:authenticatedCashierId,customerId,...amounts,currency:'USD'}});
 },{isolationLevel:'Serializable'});
}


export async function requestVoucherRedemption(cashierId:string,raw:unknown){
 const data=input.omit({cashierId:true}).parse(raw);
 const claims=verifyRetailVoucherToken(data.token);
 if(claims.sub===cashierId)throw denied();
 return prisma.$transaction(async tx=>{
 await requireMerchantBranchAccess(tx,cashierId,data.merchantId,data.branchId);
 const now=new Date();
 if(claims.exp*1000<=now.getTime())throw denied();
 const voucher=await tx.retailVoucherEntitlement.findFirst({where:{id:claims.voucherId,ownerId:claims.sub,redeemedAt:null,product:{merchantId:data.merchantId},OR:[{kind:'promotional_voucher',paymentId:null},{kind:'paid_voucher',payment:{status:'completed',currency:'USD',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]}}]}});
 if(!voucher)throw denied();
 return tx.retailVoucherRequest.create({data:{voucherId:voucher.id,presentationId:claims.jti,merchantId:data.merchantId,branchId:data.branchId,cashierId,customerId:claims.sub,expiresAt:new Date(now.getTime()+120000)},select:{id:true,status:true,expiresAt:true}});
 },{isolationLevel:'Serializable'});
}
export async function approveVoucherRequest(customerId:string,id:string){
 return prisma.$transaction(async tx=>{
 const request=await tx.retailVoucherRequest.findFirst({where:{id,customerId}});
 if(!request)throw denied();
 if(request.status==='completed'){const prior=await tx.retailVoucherUse.findUnique({where:{voucherId:request.voucherId}});if(prior?.presentationId!==request.presentationId)throw denied();return {id,status:'completed'};}
 const now=new Date();
 if(request.status!=='pending'||request.expiresAt<=now||request.cashierId===customerId)throw denied();
 await requireMerchantBranchAccess(tx,request.cashierId,request.merchantId,request.branchId);
 const voucher=await tx.retailVoucherEntitlement.findFirst({where:{id:request.voucherId,ownerId:customerId,redeemedAt:null,product:{merchantId:request.merchantId,merchant:{status:'verified'}}},include:{payment:{include:{retailFundingHold:true}}}});
 if(!voucher)throw denied();
 let amounts={grossMinor:0,feeMinor:0,netMinor:0};
 if(voucher.kind==='paid_voucher'){
 if(!voucher.payment||voucher.payment.status!=='completed'||voucher.payment.currency!=='USD'||(voucher.payment.retailFundingHold&&!voucher.payment.retailFundingHold.releasedAt))throw denied();
 const policy=await tx.merchantRetailFeePolicy.findUnique({where:{merchantId:request.merchantId}});
 if(!policy)throw denied();
 amounts=calculateRetailFee(Number(voucher.payment.amount.mul(100).toString()),policy.basisPoints);
 }else if(voucher.kind!=='promotional_voucher'||voucher.paymentId!==null)throw denied();
 const changed=await tx.retailVoucherRequest.updateMany({where:{id,customerId,status:'pending',expiresAt:{gt:now}},data:{status:'completed'}});
 if(changed.count!==1)throw denied();
 const consumed=await tx.retailVoucherEntitlement.updateMany({where:{id:voucher.id,ownerId:customerId,redeemedAt:null},data:{redeemedAt:now}});
 if(consumed.count!==1)throw denied();
 await tx.retailVoucherUse.create({data:{voucherId:voucher.id,presentationId:request.presentationId,merchantId:request.merchantId,branchId:request.branchId,cashierId:request.cashierId,customerId,...amounts,currency:'USD'}});
 return {id,status:'completed'};
 },{isolationLevel:'Serializable'});
}
export async function declineVoucherRequest(customerId:string,id:string){
 const changed=await prisma.retailVoucherRequest.updateMany({where:{id,customerId,status:'pending'},data:{status:'cancelled'}});
 if(changed.count!==1)throw denied();
 return {id,status:'cancelled'};
}


export async function listPendingVoucherRequests(customerId:string){
 const rows=await prisma.retailVoucherRequest.findMany({where:{customerId,status:'pending',expiresAt:{gt:new Date()}},select:{id:true,merchantId:true,branchId:true,expiresAt:true,voucher:{select:{id:true,kind:true,productSnapshot:true,product:{select:{merchant:{select:{displayName:true}}}}}}},orderBy:{createdAt:'desc'},take:50});
 return rows;
}
export async function getVoucherRequestStatus(cashierId:string,id:string){
 return prisma.$transaction(async tx=>{
 const request=await tx.retailVoucherRequest.findFirst({where:{id,cashierId}});
 if(!request)throw denied();
 await requireMerchantBranchAccess(tx,cashierId,request.merchantId,request.branchId);
 return {id:request.id,status:request.status==='pending'&&request.expiresAt<=new Date()?'expired':request.status,expiresAt:request.expiresAt};
 },{isolationLevel:'RepeatableRead'});
}
