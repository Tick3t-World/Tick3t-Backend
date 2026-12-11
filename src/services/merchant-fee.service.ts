import {z} from 'zod';
import prisma from '../lib/prisma';
export async function configureMerchantFee(adminId:string,merchantId:string,raw:unknown){
 const {basisPoints}=z.object({basisPoints:z.number().int().min(0).max(10000)}).strict().parse(raw);
 return prisma.$transaction(async tx=>{
  const admin=await tx.userRole.findUnique({where:{userId:adminId}});
  if(admin?.role!=='admin')throw Object.assign(new Error('Access denied'),{statusCode:403});
  const merchant=await tx.merchant.findUnique({where:{id:merchantId}});
  if(!merchant)throw Object.assign(new Error('Merchant not found'),{statusCode:404});
  return tx.merchantRetailFeePolicy.upsert({where:{merchantId},create:{merchantId,basisPoints,updatedBy:adminId},update:{basisPoints,updatedBy:adminId}});
 },{isolationLevel:'Serializable'});
}
export function calculateRetailFee(grossMinor:number,basisPoints:number){
 if(!Number.isSafeInteger(grossMinor)||grossMinor<1||grossMinor>100000||!Number.isInteger(basisPoints)||basisPoints<0||basisPoints>10000)throw new Error('Invalid retail fee inputs');
 const feeMinor=Math.floor((grossMinor*basisPoints+5000)/10000);
 return {grossMinor,feeMinor,netMinor:grossMinor-feeMinor};
}
