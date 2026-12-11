import jwt from 'jsonwebtoken';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {config} from '../config';
import prisma from '../lib/prisma';
const denied=()=>Object.assign(new Error('Voucher presentation unavailable'),{statusCode:403});
const claims=z.object({sub:z.string().min(1),voucherId:z.string().min(1),purpose:z.literal('retail-voucher-presentation'),jti:z.string().uuid(),exp:z.number().int(),iat:z.number().int()});
export async function createRetailVoucherToken(userId:string,voucherId:string){
 const voucher=await prisma.retailVoucherEntitlement.findFirst({where:{id:voucherId,ownerId:userId,redeemedAt:null,product:{merchant:{status:'verified',branches:{some:{active:true}}}},OR:[{kind:'promotional_voucher',paymentId:null},{kind:'paid_voucher',payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]}}]},select:{id:true}});
 if(!voucher)throw denied();
 return {token:jwt.sign({voucherId:voucher.id,purpose:'retail-voucher-presentation'},config.jwt.accessSecret,{algorithm:'HS256',subject:userId,jwtid:randomUUID(),audience:'tick3t-retail-voucher',issuer:'tick3t',expiresIn:60}),expiresInSeconds:60};
}
export function verifyRetailVoucherToken(token:string){
 try{if(token.length>2048)throw denied();return claims.parse(jwt.verify(token,config.jwt.accessSecret,{algorithms:['HS256'],audience:'tick3t-retail-voucher',issuer:'tick3t',maxAge:'60s'}));}catch{throw denied();}
}
