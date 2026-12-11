import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config';
import prisma from '../lib/prisma';

const claims=z.object({sub:z.string().min(1),giftId:z.string().min(1),purpose:z.literal('retail-gift-presentation'),jti:z.string().uuid(),exp:z.number().int(),iat:z.number().int()});
const denied=()=>Object.assign(new Error('Gift presentation unavailable'),{statusCode:403});
export async function createRetailGiftToken(userId:string,giftId:string){
 const now=new Date();
 const card=await prisma.giftCard.findFirst({where:{id:giftId,ownerId:userId,scope:'multi_store',currency:'USD',balanceMinor:{gt:0},payment:{status:'completed',OR:[{retailFundingHold:{is:null}},{retailFundingHold:{is:{releasedAt:{not:null}}}}]},revokedAt:null,OR:[{expiresAt:null},{expiresAt:{gt:now}}],merchantRestrictions:{some:{merchant:{status:'verified',branches:{some:{active:true}}}}}},select:{id:true}});
 if(!card)throw denied();
 const token=jwt.sign({giftId:card.id,purpose:'retail-gift-presentation'},config.jwt.accessSecret,{algorithm:'HS256',subject:userId,jwtid:randomUUID(),audience:'tick3t-retail',issuer:'tick3t',expiresIn:60});
 return {token,expiresInSeconds:60};
}
export function verifyRetailGiftToken(token:string){
 try{
  if(token.length>2048)throw denied();
  return claims.parse(jwt.verify(token,config.jwt.accessSecret,{algorithms:['HS256'],audience:'tick3t-retail',issuer:'tick3t',maxAge:'60s'}));
 }catch{throw denied();}
}
