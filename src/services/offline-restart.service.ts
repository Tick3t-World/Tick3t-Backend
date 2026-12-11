import { type KeyObject } from 'node:crypto';
import prisma from '../lib/prisma';
import { signRestartGrant } from '../lib/offline-restart-grant';
import { consumeDeviceProof } from './offline-device.service';

const denied=()=>Object.assign(new Error('Restart authorization denied'),{statusCode:403});
export async function issueRestartGrant(input:{userId:string;eventId:string;deviceId:string;manifestId:string},proof:{challengeId:string;signature:string},signing:{keyId:string;privateKey:KeyObject}){
 const {userId,eventId,deviceId,manifestId}=input;
 const staff=await prisma.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}}});
 if(!staff||staff.status!=='active')throw denied();
 if(!await consumeDeviceProof({userId,eventId,deviceId,staffId:staff.id},proof.challengeId,proof.signature))throw denied();
 return prisma.$transaction(async tx=>{
  const audit=await tx.offlineManifestAudit.findUnique({where:{id:manifestId},include:{device:{include:{staff:{include:{event:true}}}}}});
  if(!audit||audit.deviceId!==deviceId||audit.device.revokedAt||audit.device.staffId!==staff.id||audit.device.staff.userId!==userId||audit.device.staff.eventId!==eventId||audit.device.staff.status!=='active')throw denied();
  const event=audit.device.staff.event;
  if(event.status!=='published'||(event.settings as Record<string,unknown>|null)?.offlineAdmissionEnabled!==true)throw denied();
  const issuedAt=Date.now(),expiresAt=Math.min(issuedAt+30*60*1000,audit.expiresAt.getTime(),event.startsAt.getTime()+2*60*60*1000);
  if(issuedAt<audit.issuedAt.getTime()||expiresAt<=issuedAt)throw denied();
  return signRestartGrant({version:1,userId,eventId,staffId:staff.id,deviceId,manifestId,keyFingerprint:audit.device.keyFingerprint,issuedAt,expiresAt},signing.keyId,signing.privateKey);
 });
}
