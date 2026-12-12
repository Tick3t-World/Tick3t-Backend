import {issuePaidRetailVoucher} from './retail-voucher.service';
import prisma from '../lib/prisma';
import {verifyPaynowWebhook} from '../lib/paynow';
import {config} from '../config';
import {confirmGiftFunding} from './gift-card.service';

export function parseGiftProviderAmount(value:unknown):number {
 if(typeof value!=='string'||!/^\d{1,4}(\.\d{1,2})?$/.test(value))throw new Error('Invalid provider amount');
 const [whole,fraction='']=value.split('.');
 const minor=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 if(minor<100||minor>100000)throw new Error('Invalid provider amount');
 return minor;
}

// Existing PayNow adapter for controlled integration testing only.
// Production provider selection and currency guarantees require separate approval.
export async function confirmPaynowGiftCallback(paymentId:string,body:Record<string,string>){
 if(process.env.NODE_ENV!=='test'||process.env.GIFT_FUNDING_TEST_ENABLED!=='true')throw Object.assign(new Error('Gift funding unavailable'),{statusCode:503});
 if(!config.paynow.integrationKey||!verifyPaynowWebhook(body)||body.status?.toLowerCase()!=='paid')throw Object.assign(new Error('Invalid funding confirmation'),{statusCode:400});
 const payment=await prisma.payment.findUnique({where:{id:paymentId}});
 if(!payment||payment.paymentMethod!=='paynow_zw'||payment.currency!=='USD'||!payment.providerReference||payment.providerReference!==body.reference)throw new Error('Gift payment mismatch');
 // Test integration must explicitly identify the provider account as USD.
 if(process.env.GIFT_PAYNOW_TEST_CURRENCY!=='USD')throw new Error('Provider currency not configured');
 const evidence={reference:body.reference,currency:'USD',amountMinor:parseGiftProviderAmount(body.amount),status:'paid'};
 const meta=payment.metadataJson as {type?:string}|null;
 if(meta?.type==='retail_voucher')return issuePaidRetailVoucher(paymentId,evidence);
 if(meta?.type!=='gift_card')throw new Error('Unsupported gift payment type');
 return confirmGiftFunding(paymentId,evidence);
}
