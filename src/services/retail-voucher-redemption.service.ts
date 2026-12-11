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
  const voucher=await tx.retailVoucherEntitlement.findFirst({where:{id:claims.voucherId,ownerId:customerId,redeemedAt:null,product:{merchantId:data.merchantId,merchant:{status:'verified'}}},include:{payment:true}});
  if(!voucher)throw denied();
  let amounts={grossMinor:0,feeMinor:0,netMinor:0};
  if(voucher.kind==='paid_voucher'){
   if(!voucher.payment||voucher.payment.status!=='completed'||voucher.payment.currency!=='USD')throw denied();
   const policy=await tx.merchantRetailFeePolicy.findUnique({where:{merchantId:data.merchantId}});
   if(!policy)throw denied();
   amounts=calculateRetailFee(Number(voucher.payment.amount.mul(100).toString()),policy.basisPoints);
  }else if(voucher.kind!=='promotional_voucher'||voucher.paymentId!==null)throw denied();
  const changed=await tx.retailVoucherEntitlement.updateMany({where:{id:voucher.id,ownerId:customerId,redeemedAt:null},data:{redeemedAt:now}});
  if(changed.count!==1)throw denied();
  return tx.retailVoucherUse.create({data:{voucherId:voucher.id,presentationId:claims.jti,merchantId:data.merchantId,branchId:data.branchId,cashierId:authenticatedCashierId,customerId,...amounts,currency:'USD'}});
 },{isolationLevel:'Serializable'});
}
