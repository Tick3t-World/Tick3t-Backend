import { randomUUID, KeyObject, createHash } from 'node:crypto';
import prisma from '../lib/prisma';
import { signQrPayload } from '../lib/qrcode';
import { hashAdmissionCredential, offlineManifestSchema, MAX_MANIFEST_LIFETIME_MS } from '../lib/offline-manifest';
import { signOfflineManifest } from '../lib/offline-signing';

import { consumeDeviceProof } from './offline-device.service';
const denied = () => Object.assign(new Error('Offline manifest authorization denied'), {statusCode:403});

// Internal service only. Do not expose a route until a durable device registry,
// proof of possession and manifest issuance audit storage are implemented.
export async function issueOfflineManifest(input: {eventId:string;userId:string;deviceId:string},
  signing: {keyId:string;privateKey:KeyObject}, proof: {challengeId:string;signature:string}) {
  const {eventId,userId,deviceId}=input;
  const event=await prisma.event.findUnique({where:{id:eventId}});
  const staff=await prisma.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}}});
  if (!event || event.status!=='published' || !staff || staff.status!=='active') throw denied();
  const settings=event.settings as Record<string,unknown>|null;
  if (settings?.offlineAdmissionEnabled!==true) throw denied();
  if (!await consumeDeviceProof({eventId,staffId:staff.id,deviceId,userId},proof.challengeId,proof.signature)) throw denied();
  const now=Date.now();
  const opens=event.startsAt.getTime()-2*60*60*1000;
  const closes=event.startsAt.getTime()+2*60*60*1000;
  if(now<opens || now>=closes) throw denied();
  const tickets=await prisma.ticket.findMany({where:{eventId,status:'valid',NOT:{listing:{is:{status:{in:['active','reserved']}}}}},select:{id:true,qrCodeSecret:true},take:100001});
  if(tickets.length>100000) throw Object.assign(new Error('Offline manifest capacity exceeded'),{statusCode:409});
  const credentials=tickets.map(t=>({ticketId:t.id,credentialHash:hashAdmissionCredential(signQrPayload(t.qrCodeSecret))}));
  const manifest=offlineManifestSchema.parse({version:1,manifestId:randomUUID(),eventId,staffId:staff.id,deviceId,issuedAt:now,expiresAt:Math.min(now+MAX_MANIFEST_LIFETIME_MS,closes),credentialHashes:credentials.map(t=>t.credentialHash)});
  const envelope=signOfflineManifest(manifest,signing.keyId,signing.privateKey);
  await prisma.$transaction(async tx=>{
    const device=await tx.offlineDevice.findFirst({where:{id:deviceId,staffId:staff.id,revokedAt:null,staff:{status:'active'}}});
    if(!device)throw denied();
    await tx.offlineManifestAudit.create({data:{id:manifest.manifestId,deviceId,keyId:signing.keyId,envelopeHash:createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),credentialCount:manifest.credentialHashes.length,issuedAt:new Date(manifest.issuedAt),expiresAt:new Date(manifest.expiresAt)}});
    for(let offset=0;offset<credentials.length;offset+=1000){
      await tx.offlineManifestCredential.createMany({data:credentials.slice(offset,offset+1000).map(c=>({...c,manifestId:manifest.manifestId}))});
    }
  },{timeout:60000});
  return envelope;
}
