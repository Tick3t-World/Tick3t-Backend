import {z} from 'zod';
import {Prisma} from '@prisma/client';
import prisma from '../lib/prisma';
const denied=()=>Object.assign(new Error('Merchant payout unavailable'),{statusCode:403});
export async function balance(tx:Prisma.TransactionClient,merchantId:string){
 const gifts=await tx.retailSettlementCredit.aggregate({where:{currency:'USD',redemption:{merchantId,status:'completed',giftCard:{payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]},revokedAt:null}}},_sum:{netMinor:true}});
 const vouchers=await tx.retailVoucherUse.aggregate({where:{merchantId,currency:'USD',voucher:{kind:'paid_voucher',payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]}}},_sum:{netMinor:true}});
 const payouts=await tx.merchantRetailPayout.aggregate({where:{merchantId,currency:'USD',status:{in:['pending','approved','paid']}},_sum:{amountMinor:true}});
 const earnedMinor=(gifts._sum.netMinor??0)+(vouchers._sum.netMinor??0);
 const committedMinor=payouts._sum.amountMinor??0;
 // Test policy only; production reserve terms require commercial approval.
 const reserveBps=Number(process.env.RETAIL_SETTLEMENT_RESERVE_BPS??'0');
 if(!Number.isInteger(reserveBps)||reserveBps<0||reserveBps>10000)throw new Error('Invalid settlement reserve policy');
 const reserveMinor=Number((BigInt(earnedMinor)*BigInt(reserveBps)+9999n)/10000n);
 return {earnedMinor,committedMinor,reserveMinor,reserveBps,availableMinor:earnedMinor-committedMinor-reserveMinor,currency:'USD'};
}
export async function requireVerifiedDestination(tx:Prisma.TransactionClient,merchantId:string){
 const destination=await tx.merchantRetailPayoutDestination.findUnique({where:{merchantId}});
 if(!destination?.verifiedAt||!destination.verifiedBy||destination.provider!=='sandbox')throw denied();
 return destination;
}
async function requireOwner(tx:Prisma.TransactionClient,userId:string,merchantId:string){
 const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.role!=='owner'||member.merchant.status!=='verified')throw denied();
}
export async function getRetailPayoutBalance(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{await requireOwner(tx,userId,merchantId);const destination=await tx.merchantRetailPayoutDestination.findUnique({where:{merchantId}});return {...await balance(tx,merchantId),destinationVerified:!!(destination?.verifiedAt&&destination.verifiedBy&&destination.provider==='sandbox'),payoutAvailable:!!(destination?.verifiedAt&&destination.verifiedBy&&destination.provider==='sandbox')&&process.env.NODE_ENV==='test'&&process.env.RETAIL_PAYOUT_TEST_ENABLED==='true'};},{isolationLevel:'RepeatableRead'});
}
export async function requestRetailPayout(userId:string,merchantId:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw denied();
 const data=z.object({amountMinor:z.number().int().min(1).max(2147483647),requestKey:z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 await requireOwner(tx,userId,merchantId);
 const prior=await tx.merchantRetailPayout.findUnique({where:{merchantId_requestKey:{merchantId,requestKey:data.requestKey}}});
 if(prior){if(prior.amountMinor!==data.amountMinor||prior.requestedBy!==userId)throw Object.assign(new Error('Request key conflict'),{statusCode:409});return prior;}
 await requireVerifiedDestination(tx,merchantId);
 const funds=await balance(tx,merchantId);
 if(!Number.isSafeInteger(funds.availableMinor)||funds.availableMinor<data.amountMinor)throw Object.assign(new Error('Insufficient accounting balance'),{statusCode:409});
 return tx.merchantRetailPayout.create({data:{merchantId,requestedBy:userId,requestKey:data.requestKey,amountMinor:data.amountMinor,currency:'USD'}});
 },{isolationLevel:'Serializable'});
}


export async function reviewRetailPayout(adminId:string,id:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.RETAIL_PAYOUT_TEST_ENABLED!=='true')throw denied();
 const {decision}=z.object({decision:z.enum(['approved','rejected'])}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 const admin=await tx.userRole.findUnique({where:{userId:adminId}});
 if(admin?.role!=='admin')throw denied();
 const payout=await tx.merchantRetailPayout.findUnique({where:{id},include:{merchant:true}});
 if(!payout||payout.requestedBy===adminId)throw denied();
 if(payout.status===decision)return {id,status:decision};
 if(payout.status!=='pending'||(decision==='approved'&&payout.merchant.status!=='verified'))throw Object.assign(new Error('Payout cannot be reviewed'),{statusCode:409});
 if(decision==='approved'){await requireVerifiedDestination(tx,payout.merchantId);const funds=await balance(tx,payout.merchantId);if(!Number.isSafeInteger(funds.availableMinor)||funds.availableMinor<0)throw Object.assign(new Error('Settlement balance requires reconciliation'),{statusCode:409});}
 const changed=await tx.merchantRetailPayout.updateMany({where:{id,status:'pending'},data:{status:decision,reviewedBy:adminId,reviewedAt:new Date()}});
 if(changed.count!==1)throw Object.assign(new Error('Payout review conflicted'),{statusCode:409});
 return {id,status:decision};
 },{isolationLevel:'Serializable'});
}
export async function listMerchantRetailPayouts(userId:string,merchantId:string,raw:unknown){
 const {page}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 await requireOwner(tx,userId,merchantId);
 const rows=await tx.merchantRetailPayout.findMany({where:{merchantId},select:{id:true,amountMinor:true,currency:true,status:true,createdAt:true,reviewedAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*25,take:26});
 return {items:rows.slice(0,25),page,hasMore:rows.length>25};
 },{isolationLevel:'RepeatableRead'});
}

export async function listAdminRetailPayouts(adminId:string,raw:unknown){
 const {page,status}=z.object({page:z.coerce.number().int().min(1).max(10000).default(1),status:z.enum(['pending','approved','rejected','paid']).optional()}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
 const admin=await tx.userRole.findUnique({where:{userId:adminId}});if(admin?.role!=='admin')throw denied();
 const rows=await tx.merchantRetailPayout.findMany({where:status?{status}:{},select:{id:true,merchantId:true,merchant:{select:{displayName:true}},amountMinor:true,currency:true,status:true,createdAt:true,reviewedAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*25,take:26});
 return {items:rows.slice(0,25),page,hasMore:rows.length>25,reviewAvailable:process.env.NODE_ENV==='test'&&process.env.RETAIL_PAYOUT_TEST_ENABLED==='true'};
 },{isolationLevel:'RepeatableRead'});
}
