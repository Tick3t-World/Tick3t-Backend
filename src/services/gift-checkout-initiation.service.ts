import {randomBytes} from 'node:crypto';
import prisma from '../lib/prisma';
import {prepareMultiStoreFunding} from './multi-store-gift.service';

export async function prepareGiftCheckoutRecord(userId:string,raw:unknown){
 if(process.env.NODE_ENV!=='test'||process.env.GIFT_FUNDING_TEST_ENABLED!=='true'||process.env.GIFT_PAYNOW_TEST_CURRENCY!=='USD')throw Object.assign(new Error('Gift funding unavailable'),{statusCode:503});
 const prepared=await prepareMultiStoreFunding(userId,raw);
 return prisma.$transaction(async tx=>{
  const payment=await tx.payment.create({data:{userId,amount:(prepared.amountMinor/100).toFixed(2),currency:prepared.currency,paymentMethod:'paynow_zw',status:'pending',metadataJson:prepared.metadata}});
  const reference='T3-'+randomBytes(12).toString('hex')+'-'+payment.id;
  await tx.payment.update({where:{id:payment.id},data:{providerReference:reference}});
  return {paymentId:payment.id,reference,amountMinor:prepared.amountMinor,currency:prepared.currency};
 },{isolationLevel:'Serializable'});
}
