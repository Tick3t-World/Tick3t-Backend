import prisma from '../lib/prisma';
export async function getMerchantSettlementSummary(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}}});
  if(!member?.active||member.role!=='owner')throw Object.assign(new Error('Merchant access denied'),{statusCode:403});
  const credits=await tx.retailSettlementCredit.aggregate({where:{currency:'USD',redemption:{merchantId,status:'completed'}},_sum:{grossMinor:true,feeMinor:true,netMinor:true},_count:true});
  const completed=await tx.retailGiftRedemption.aggregate({where:{merchantId,status:'completed',currency:'USD'},_sum:{amountMinor:true},_count:true});
  const grossMinor=credits._sum.grossMinor??0,feeMinor=credits._sum.feeMinor??0,netMinor=credits._sum.netMinor??0;
  const vouchers=await tx.retailVoucherUse.aggregate({where:{currency:'USD',merchantId},_sum:{grossMinor:true,feeMinor:true,netMinor:true},_count:true});
  const voucherGrossMinor=vouchers._sum.grossMinor??0,voucherFeeMinor=vouchers._sum.feeMinor??0,voucherNetMinor=vouchers._sum.netMinor??0;
  const voucherAccountingDifferenceMinor=voucherGrossMinor-voucherFeeMinor-voucherNetMinor;
  return {currency:'USD',grossMinor,feeMinor,netMinor,voucherGrossMinor,voucherFeeMinor,voucherNetMinor,voucherCount:vouchers._count,voucherAccountingDifferenceMinor,totalGrossMinor:grossMinor+voucherGrossMinor,totalFeeMinor:feeMinor+voucherFeeMinor,totalNetMinor:netMinor+voucherNetMinor,creditCount:credits._count,completedCount:completed._count,missingCreditCount:completed._count-credits._count,redemptionDifferenceMinor:(completed._sum.amountMinor??0)-grossMinor,accountingDifferenceMinor:grossMinor-feeMinor-netMinor,payoutAvailable:false};
 },{isolationLevel:'RepeatableRead'});
}


export async function getPlatformRetailReconciliation(adminId:string){
 return prisma.$transaction(async tx=>{
  const admin=await tx.userRole.findUnique({where:{userId:adminId}});
  if(admin?.role!=='admin')throw Object.assign(new Error('Access denied'),{statusCode:403});
  const credits=await tx.retailSettlementCredit.aggregate({where:{currency:'USD',redemption:{status:'completed'}},_sum:{grossMinor:true,feeMinor:true,netMinor:true},_count:true});
  const redemptions=await tx.retailGiftRedemption.aggregate({where:{currency:'USD',status:'completed'},_sum:{amountMinor:true},_count:true});
  const missing=await tx.retailGiftRedemption.count({where:{status:'completed',settlement:null}});
  const orphaned=await tx.retailSettlementCredit.count({where:{redemption:{status:{not:'completed'}}}});
  const ledger=await tx.giftCardEntry.aggregate({where:{kind:'retail_spend',card:{currency:'USD'}},_sum:{deltaMinor:true},_count:true});
  const grossMinor=credits._sum.grossMinor??0,feeMinor=credits._sum.feeMinor??0,netMinor=credits._sum.netMinor??0;
  const vouchers=await tx.retailVoucherUse.aggregate({where:{currency:'USD'},_sum:{grossMinor:true,feeMinor:true,netMinor:true},_count:true});
  const voucherGrossMinor=vouchers._sum.grossMinor??0,voucherFeeMinor=vouchers._sum.feeMinor??0,voucherNetMinor=vouchers._sum.netMinor??0;
  const voucherAccountingDifferenceMinor=voucherGrossMinor-voucherFeeMinor-voucherNetMinor;
  return {currency:'USD',grossMinor,feeMinor,netMinor,voucherGrossMinor,voucherFeeMinor,voucherNetMinor,voucherCount:vouchers._count,voucherAccountingDifferenceMinor,totalGrossMinor:grossMinor+voucherGrossMinor,totalFeeMinor:feeMinor+voucherFeeMinor,totalNetMinor:netMinor+voucherNetMinor,completedCount:redemptions._count,creditCount:credits._count,missingCreditCount:missing,unexpectedCreditCount:orphaned,ledgerEntryCount:ledger._count,redemptionDifferenceMinor:(redemptions._sum.amountMinor??0)-grossMinor,ledgerDifferenceMinor:-(ledger._sum.deltaMinor??0)-grossMinor,accountingDifferenceMinor:grossMinor-feeMinor-netMinor,payoutAvailable:false};
 },{isolationLevel:'RepeatableRead'});
}
