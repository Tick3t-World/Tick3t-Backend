import prisma from '../lib/prisma';
export async function getMerchantSettlementSummary(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}}});
  if(!member?.active||member.role!=='owner')throw Object.assign(new Error('Merchant access denied'),{statusCode:403});
  const credits=await tx.retailSettlementCredit.aggregate({where:{currency:'USD',redemption:{merchantId,status:'completed'}},_sum:{grossMinor:true,feeMinor:true,netMinor:true},_count:true});
  const completed=await tx.retailGiftRedemption.aggregate({where:{merchantId,status:'completed',currency:'USD'},_sum:{amountMinor:true},_count:true});
  const grossMinor=credits._sum.grossMinor??0,feeMinor=credits._sum.feeMinor??0,netMinor=credits._sum.netMinor??0;
  return {currency:'USD',grossMinor,feeMinor,netMinor,creditCount:credits._count,completedCount:completed._count,missingCreditCount:completed._count-credits._count,redemptionDifferenceMinor:(completed._sum.amountMinor??0)-grossMinor,accountingDifferenceMinor:grossMinor-feeMinor-netMinor,payoutAvailable:false};
 },{isolationLevel:'RepeatableRead'});
}
