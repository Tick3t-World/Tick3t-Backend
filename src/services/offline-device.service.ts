import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import prisma from '../lib/prisma';

const denied = () => Object.assign(new Error('Offline device authorization denied'), {statusCode:403});
async function activeStaff(eventId:string,userId:string) {
  const staff=await prisma.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}},include:{event:true}});
  if(!staff || staff.status!=='active' || staff.event.status!=='published' || (staff.event.settings as Record<string,unknown>)?.offlineAdmissionEnabled!==true) throw denied();
  return staff;
}
export async function registerOfflineDevice(eventId:string,userId:string,pem:string) {
  const staff=await activeStaff(eventId,userId);
  if(pem.length>2048 || !pem.startsWith('-----BEGIN PUBLIC KEY-----')) throw denied();
  const key=createPublicKey(pem);
  if(key.asymmetricKeyType!=='ed25519') throw denied();
  const fingerprint=createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
  const device=await prisma.offlineDevice.upsert({where:{staffId_keyFingerprint:{staffId:staff.id,keyFingerprint:fingerprint}},create:{staffId:staff.id,keyFingerprint:fingerprint,publicKeyPem:key.export({type:'spki',format:'pem'}).toString()},update:{}});
  if(device.revokedAt) throw denied();
  return {id:device.id,keyFingerprint:fingerprint};
}
export async function createDeviceChallenge(eventId:string,userId:string,deviceId:string) {
  const staff=await activeStaff(eventId,userId);
  const device=await prisma.offlineDevice.findFirst({where:{id:deviceId,staffId:staff.id,revokedAt:null}});
  if(!device) throw denied();
  return prisma.offlineDeviceChallenge.create({data:{deviceId,nonce:randomBytes(32).toString('base64url'),expiresAt:new Date(Date.now()+120000)}});
}
export function challengeBytes(scope:{eventId:string;staffId:string;deviceId:string;challengeId:string;nonce:string}) {
  return Buffer.from(JSON.stringify(['tick3t:vouch:manifest-request',1,scope.eventId,scope.staffId,scope.deviceId,scope.challengeId,scope.nonce]),'utf8');
}
export async function consumeDeviceProof(scope:{eventId:string;staffId:string;deviceId:string;userId:string},challengeId:string,signature:string) {
  const staff=await activeStaff(scope.eventId,scope.userId);
  if(staff.id!==scope.staffId || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  const challenge=await prisma.offlineDeviceChallenge.findFirst({where:{id:challengeId,deviceId:scope.deviceId,consumedAt:null,expiresAt:{gt:new Date()},device:{staffId:staff.id,revokedAt:null}},include:{device:true}});
  if(!challenge || !verify(null,challengeBytes({...scope,challengeId,nonce:challenge.nonce}),createPublicKey(challenge.device.publicKeyPem),Buffer.from(signature,'base64url'))) return false;
  const claimed=await prisma.offlineDeviceChallenge.updateMany({where:{id:challengeId,consumedAt:null,expiresAt:{gt:new Date()},device:{revokedAt:null,staff:{status:'active'}}},data:{consumedAt:new Date()}});
  return claimed.count===1;
}

export async function revokeOfflineDevice(eventId:string,userId:string,deviceId:string) {
  // Device owners can revoke their own devices even after staff access is removed.
  const result=await prisma.offlineDevice.updateMany({
    where:{id:deviceId,revokedAt:null,staff:{eventId,userId}},
    data:{revokedAt:new Date()}
  });
  if(result.count!==1) throw denied();
  return {revoked:true};
}
