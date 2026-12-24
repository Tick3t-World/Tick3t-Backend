import {preparePaidRetailVoucher} from './retail-voucher.service';
import {prepareBrandedGiftFunding} from './branded-gift-funding.service';
import {randomBytes,createHash} from 'node:crypto';
import {Prisma} from '@prisma/client';
import prisma from '../lib/prisma';
import {prepareMultiStoreFunding} from './multi-store-gift.service';
import {prepareTick3tGiftFunding} from './gift-card.service';
import {getSmilePaySandbox} from '../lib/smilepay';

const prepareGiftFunding = {
  multi_store: prepareMultiStoreFunding,
  branded: prepareBrandedGiftFunding,
  paid_voucher: preparePaidRetailVoucher,
  tick3t: prepareTick3tGiftFunding,
};
export type GiftCheckoutKind = keyof typeof prepareGiftFunding;

export async function prepareGiftCheckoutRecord(userId: string, raw: unknown, key: string, kind: GiftCheckoutKind = 'multi_store') {
  if (process.env.NODE_ENV !== 'test' || process.env.GIFT_FUNDING_TEST_ENABLED !== 'true' || process.env.GIFT_PAYNOW_TEST_CURRENCY !== 'USD') {
    throw Object.assign(new Error('Gift funding unavailable'), { statusCode: 503 });
  }
  return prepareGiftCheckoutForGateway(userId, raw, key, kind, 'paynow_zw');
}

export async function prepareGiftCheckoutForGateway(
  userId: string, raw: unknown, key: string, kind: GiftCheckoutKind, paymentMethod: 'paynow_zw' | 'smilepay_zw',
) {
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) throw Object.assign(new Error('Invalid checkout key'), { statusCode: 400 });
  const prepared = await prepareGiftFunding[kind](userId, raw);
  const fingerprint = createHash('sha256').update(JSON.stringify({ kind, prepared })).digest('hex');

  const recover = async () => {
    const existing = await prisma.giftCheckoutKey.findUnique({
      where: { userId_key: { userId, key } }, include: { payment: true },
    });
    if (!existing) return null;
    if (existing.fingerprint !== fingerprint || existing.payment.paymentMethod !== paymentMethod || !existing.payment.providerReference) {
      throw Object.assign(new Error('Checkout key already used for a different purchase'), { statusCode: 409 });
    }
    return {
      paymentId: existing.paymentId, reference: existing.payment.providerReference,
      amountMinor: prepared.amountMinor, currency: prepared.currency, reused: true,
    };
  };
  const existing = await recover();
  if (existing) return existing;

  try {
    return await prisma.$transaction(async tx => {
      const payment = await tx.payment.create({ data: {
        userId, amount: (prepared.amountMinor / 100).toFixed(2), currency: prepared.currency,
        paymentMethod, status: 'pending', metadataJson: prepared.metadata,
      } });
      const reference = paymentMethod === 'smilepay_zw'
        ? 'T3S-' + randomBytes(16).toString('hex')
        : 'T3-' + randomBytes(12).toString('hex') + '-' + payment.id;
      await tx.payment.update({ where: { id: payment.id }, data: { providerReference: reference } });
      await tx.giftCheckoutKey.create({ data: { userId, key, fingerprint, paymentId: payment.id } });
      return { paymentId: payment.id, reference, amountMinor: prepared.amountMinor, currency: prepared.currency, reused: false };
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
      const prior = await recover();
      if (prior) return prior;
    }
    throw error;
  }
}

// Injected sandbox transport only: never calls a live gateway from this service.
type SandboxCheckout = (input:{reference:string;amountMinor:number;currency:string})=>Promise<{redirectUrl:string;reference:string}>;
export async function initiateSandboxGiftCheckout(userId:string,raw:unknown,key:string,transport:SandboxCheckout,kind:'multi_store'|'branded'|'paid_voucher'='multi_store'){
 const record=await prepareGiftCheckoutRecord(userId,raw,key,kind);
 if(record.reused)throw Object.assign(new Error('Checkout already prepared; reconcile existing payment before retrying provider'),{statusCode:409});
 const result=await transport({reference:record.reference,amountMinor:record.amountMinor,currency:record.currency});
 if(result.reference!==record.reference)throw new Error('Checkout reference mismatch');
 const url=new URL(result.redirectUrl);
 if(url.protocol!=='https:'||url.username||url.password)throw new Error('Invalid checkout URL');
 return {paymentId:record.paymentId,amountMinor:record.amountMinor,currency:record.currency,redirectUrl:url.toString(),status:'pending'};
}


// Read-only recovery, independent of current catalogue availability.
export async function getRetailCheckoutStatus(userId:string,paymentId:string){
 const p=await prisma.payment.findFirst({where:{id:paymentId,userId,giftCheckoutKey:{isNot:null}},select:{id:true,status:true,amount:true,currency:true,metadataJson:true,paymentMethod:true,giftCheckoutKey:{select:{redirectUrl:true}},giftCard:{select:{id:true}},retailVoucher:{select:{id:true}}}});
 if(!p)throw Object.assign(new Error('Checkout unavailable'),{statusCode:404});
 const meta=p.metadataJson as {type?:string}|null;
 if(!['gift_card','retail_voucher'].includes(meta?.type??''))throw Object.assign(new Error('Checkout unavailable'),{statusCode:404});
 const fulfillmentId=p.giftCard?.id??p.retailVoucher?.id??null;
 const sandbox = p.paymentMethod === 'smilepay_zw' && getSmilePaySandbox() !== null;
 return {paymentId:p.id,status:p.status,amountMinor:Number(p.amount.mul(100).toString()),currency:p.currency,fulfillmentStatus:fulfillmentId?'issued':p.status==='completed'?'reconciliation_required':'not_issued',checkoutAvailable:sandbox,
  ...(sandbox && p.status === 'pending' && p.giftCheckoutKey?.redirectUrl ? {redirectUrl:p.giftCheckoutKey.redirectUrl} : {})};
}


export async function listRetailCheckoutHistory(userId:string,page:number){
 if(!Number.isInteger(page)||page<1||page>10000)throw Object.assign(new Error('Invalid page'),{statusCode:400});
 const rows=await prisma.payment.findMany({where:{userId,giftCheckoutKey:{isNot:null}},select:{id:true,status:true,amount:true,currency:true,createdAt:true,giftCard:{select:{id:true}},retailVoucher:{select:{id:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*25,take:26});
 return {items:rows.slice(0,25).map(p=>({paymentId:p.id,status:p.status,amountMinor:Number(p.amount.mul(100).toString()),currency:p.currency,createdAt:p.createdAt,fulfillmentStatus:p.giftCard||p.retailVoucher?'issued':p.status==='completed'?'reconciliation_required':'not_issued'})),page,hasMore:rows.length>25};
}


// Recover an interrupted preparation using the original purchaser-scoped key.
export async function recoverRetailCheckout(userId:string,key:string){
 if(!/^[a-zA-Z0-9_-]{16,128}$/.test(key))throw Object.assign(new Error('Invalid checkout key'),{statusCode:400});
 const record=await prisma.giftCheckoutKey.findUnique({where:{userId_key:{userId,key}},select:{paymentId:true}});
 if(!record)throw Object.assign(new Error('Checkout unavailable'),{statusCode:404});
 return getRetailCheckoutStatus(userId,record.paymentId);
}


// Cancellation is intentionally limited to records already marked failed by a trusted
// payment reconciliation process. Pending records may still receive a provider callback.
export async function releaseFailedRetailCheckout(userId:string,key:string){
 const status=await recoverRetailCheckout(userId,key);
 if(status.status!=='failed'||status.fulfillmentStatus!=='not_issued')throw Object.assign(new Error('Checkout requires reconciliation before release'),{statusCode:409});
 return {paymentId:status.paymentId,releaseAllowed:true};
}
