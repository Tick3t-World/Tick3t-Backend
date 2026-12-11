import { randomUUID, KeyObject } from 'node:crypto';
import prisma from '../lib/prisma';
import { signQrPayload } from '../lib/qrcode';
import { hashAdmissionCredential, offlineManifestSchema, MAX_MANIFEST_LIFETIME_MS } from '../lib/offline-manifest';
import { signOfflineManifest } from '../lib/offline-signing';

type DeviceAuthorization = (scope: {eventId:string;staffId:string;deviceId:string;userId:string}) => Promise<boolean>;
const denied = () => Object.assign(new Error('Offline manifest authorization denied'), {statusCode:403});

// Internal service only. Do not expose a route until a durable device registry,
// proof of possession and manifest issuance audit storage are implemented.
export async function issueOfflineManifest(input: {eventId:string;userId:string;deviceId:string},
  signing: {keyId:string;privateKey:KeyObject}, authorizeDevice: DeviceAuthorization) {
  const {eventId,userId,deviceId}=input;
  const event=await prisma.event.findUnique({where:{id:eventId}});
  const staff=await prisma.eventStaff.findUnique({where:{eventId_userId:{eventId,userId}}});
  if (!event || event.status!=='published' || !staff || staff.status!=='active') throw denied();
  const settings=event.settings as Record<string,unknown>|null;
  if (settings?.offlineAdmissionEnabled!==true) throw denied();
  if (!await authorizeDevice({eventId,staffId:staff.id,deviceId,userId})) throw denied();
  const now=Date.now();
  const opens=event.startsAt.getTime()-2*60*60*1000;
  const closes=event.startsAt.getTime()+2*60*60*1000;
  if(now<opens || now>=closes) throw denied();
  const tickets=await prisma.ticket.findMany({where:{eventId,status:'valid',NOT:{listing:{is:{status:{in:['active','reserved']}}}}},select:{qrCodeSecret:true},take:100001});
  if(tickets.length>100000) throw Object.assign(new Error('Offline manifest capacity exceeded'),{statusCode:409});
  const manifest=offlineManifestSchema.parse({version:1,manifestId:randomUUID(),eventId,staffId:staff.id,deviceId,issuedAt:now,expiresAt:Math.min(now+MAX_MANIFEST_LIFETIME_MS,closes),credentialHashes:tickets.map(t=>hashAdmissionCredential(signQrPayload(t.qrCodeSecret)))});
  return signOfflineManifest(manifest,signing.keyId,signing.privateKey);
}
