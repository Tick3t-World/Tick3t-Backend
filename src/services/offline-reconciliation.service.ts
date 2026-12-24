import { createHash, KeyObject } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { OfflineEnvelope } from '../lib/offline-signing';
import { verifyScopedManifest, hashAdmissionCredential } from '../lib/offline-manifest';
import { verifyOfflineScan, assertSameOfflineScan } from '../lib/offline-reconciliation';
import { signQrPayload } from '../lib/qrcode';

export async function reconcileOfflineScan(userId:string, manifestId:string, envelope:OfflineEnvelope, input:unknown, keys:ReadonlyMap<string,KeyObject>) {
  const audit=await prisma.offlineManifestAudit.findUnique({where:{id:manifestId},include:{device:{include:{staff:true}}}});
  if(!audit || audit.device.staff.userId!==userId) throw Object.assign(new Error('Forbidden'),{statusCode:403});
  const scan=verifyOfflineScan(input,audit.device.publicKeyPem);
  if(scan.manifestId!==manifestId || createHash('sha256').update(JSON.stringify(envelope)).digest('hex')!==audit.envelopeHash) throw new Error('Manifest mismatch');
  const manifest=verifyScopedManifest(envelope,keys,{eventId:audit.device.staff.eventId,staffId:audit.device.staffId,deviceId:audit.deviceId},scan.capturedAt);
  if(manifest.manifestId!==manifestId || !manifest.credentialHashes.includes(scan.credentialHash)) throw new Error('Credential not authorized by manifest');
  const where={manifestId_clientScanId:{manifestId,clientScanId:scan.clientScanId}};
  for(let attempt=0;attempt<3;attempt++){
    try {
      return await prisma.$transaction(async tx=>{
        const previous=await tx.offlineScanReceipt.findUnique({where});
        if(previous){assertSameOfflineScan(scan,previous);return previous;}
        const device=await tx.offlineDevice.findUniqueOrThrow({where:{id:audit.deviceId},include:{staff:{include:{event:true}}}});
        const event=device.staff.event;
        let outcome='review',reason='Offline capture requires review',ticketId:string|undefined;
        if(device.revokedAt || device.staff.status!=='active' || event.status!=='published' || (event.settings as Record<string,unknown>)?.offlineAdmissionEnabled!==true) reason='Authorization changed';
        else if(scan.capturedAt>Date.now() || Date.now()>audit.expiresAt.getTime()+24*60*60*1000) reason='Capture or synchronization time outside policy';
        else {
          const association=await tx.offlineManifestCredential.findUnique({where:{manifestId_credentialHash:{manifestId,credentialHash:scan.credentialHash}}});
          const ticket=association?await tx.ticket.findFirst({where:{id:association.ticketId,eventId:event.id},select:{id:true,qrCodeSecret:true}}):null;
          if(ticket && hashAdmissionCredential(signQrPayload(ticket.qrCodeSecret))===scan.credentialHash){
            ticketId=ticket.id;
            const claimed=await tx.ticket.updateMany({where:{id:ticket.id,status:'valid',qrCodeSecret:ticket.qrCodeSecret,NOT:{listing:{is:{status:{in:['active','reserved']}}}}},data:{status:'used',usedAt:new Date()}});
            if(claimed.count===1){
              outcome='confirmed';reason='Central claim accepted';
              await tx.scanLog.create({data:{ticketId,eventId:event.id,scannerId:userId,result:'valid',syncedAt:new Date(),deviceInfo:{offline:true,manifestId,clientScanId:scan.clientScanId,capturedAt:scan.capturedAt}}});
              await tx.eventStaff.update({where:{id:device.staffId},data:{scanCount:{increment:1},lastActivityAt:new Date()}});
            }else{outcome='conflict';reason='Ticket no longer eligible';}
          }else reason='Credential no longer recognized';
        }
        return tx.offlineScanReceipt.create({data:{manifestId,clientScanId:scan.clientScanId,credentialHash:scan.credentialHash,capturedAt:new Date(scan.capturedAt),outcome,reason,ticketId}});
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    }catch(error){
      if(!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2034','P2002'].includes(error.code) || attempt===2)throw error;
    }
  }
  throw new Error('Reconciliation retry exhausted');
}
