import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, randomBytes, sign, createHash } from 'node:crypto';
import prisma from '../src/lib/prisma';
import { signQrPayload, generateQrSecret } from '../src/lib/qrcode';
import { hashAdmissionCredential } from '../src/lib/offline-manifest';
import { signOfflineManifest } from '../src/lib/offline-signing';
import { offlineScanBytes } from '../src/lib/offline-reconciliation';
import { listOfflineConflicts, resolveOfflineConflict } from '../src/services/offline-review.service';
import { reconcileOfflineScan } from '../src/services/offline-reconciliation.service';

test('concurrent offline claims produce one confirmation and durable retry receipts', async()=>{
  const user=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
  let eventId:string|undefined;
  try {
    await prisma.organizerProfile.create({data:{id:user.id}});
    const event=await prisma.event.create({data:{organizerId:user.id,title:'Offline test',startsAt:new Date(),status:'published',totalCapacity:1,eventCode:randomBytes(3).toString('hex').toUpperCase(),settings:{offlineAdmissionEnabled:true}}});
    eventId=event.id;
    const staff=await prisma.eventStaff.create({data:{eventId,userId:user.id}});
    const tier=await prisma.ticketTier.create({data:{eventId,name:'General',price:1,totalSupply:1,remainingSupply:0}});
    const ticket=await prisma.ticket.create({data:{eventId,ticketTierId:tier.id,ownerId:user.id,purchaserId:user.id,qrCodeSecret:generateQrSecret(randomUUID()),purchasePrice:1,originalPrice:1}});
    const server=generateKeyPairSync('ed25519');
    const keys=new Map([['test',server.publicKey]]);
    const hash=hashAdmissionCredential(signQrPayload(ticket.qrCodeSecret));
    async function setup(){
      const key=generateKeyPairSync('ed25519');
      const pem=key.publicKey.export({type:'spki',format:'pem'}).toString();
      const device=await prisma.offlineDevice.create({data:{staffId:staff.id,publicKeyPem:pem,keyFingerprint:createHash('sha256').update(pem).digest('hex')}});
      const now=Date.now(),manifestId=randomUUID();
      const envelope=signOfflineManifest({version:1,manifestId,eventId,staffId:staff.id,deviceId:device.id,issuedAt:now-1000,expiresAt:now+60000,credentialHashes:[hash]},'test',server.privateKey);
      await prisma.offlineManifestAudit.create({data:{id:manifestId,deviceId:device.id,keyId:'test',envelopeHash:createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),credentialCount:1,issuedAt:new Date(now-1000),expiresAt:new Date(now+60000)}});
      await prisma.offlineManifestCredential.create({data:{manifestId,credentialHash:hash,ticketId:ticket.id}});
      const input={manifestId,clientScanId:randomUUID(),credentialHash:hash,capturedAt:now};
      const scan={...input,signature:sign(null,offlineScanBytes(input),key.privateKey).toString('base64url')};
      return ()=>reconcileOfflineScan(user.id,manifestId,envelope,scan,keys);
    }
    const [a,b]=await Promise.all([setup(),setup()]);
    const results=await Promise.all([a(),b()]);
    assert.deepEqual(results.map(r=>r.outcome).sort(),['confirmed','conflict']);
    assert.equal((await a()).id,results[0].id);
    assert.equal((await b()).id,results[1].id);
    assert.equal(await prisma.scanLog.count({where:{eventId,result:'valid'}}),1);
    assert.equal((await prisma.ticket.findUniqueOrThrow({where:{id:ticket.id}})).status,'used');
    const conflict=results.find(r=>r.outcome==='conflict')!;
    const outsider=await prisma.user.create({data:{email:randomUUID()+'@example.test'}});
    try {
      await prisma.eventStaff.create({data:{eventId,userId:outsider.id,role:'validator'}});
      await assert.rejects(()=>listOfflineConflicts(event.id,outsider.id),{statusCode:403});
      await assert.rejects(()=>resolveOfflineConflict(event.id,outsider.id,conflict.id,'denied','Unauthorized review'),{statusCode:403});
      await prisma.eventStaff.update({where:{eventId_userId:{eventId:event.id,userId:outsider.id}},data:{role:'supervisor'}});
      assert.equal((await listOfflineConflicts(event.id,outsider.id)).items.length,1);
      const review=await resolveOfflineConflict(event.id,outsider.id,conflict.id,'acknowledged','Duplicate admission investigated');
      assert.equal(review.reviewerId,outsider.id);
      await assert.rejects(()=>resolveOfflineConflict(event.id,user.id,conflict.id,'denied','Second review attempt'),{statusCode:409});
      assert.equal((await prisma.offlineScanReceipt.findUniqueOrThrow({where:{id:conflict.id}})).outcome,'conflict');
      assert.equal((await prisma.ticket.findUniqueOrThrow({where:{id:ticket.id}})).status,'used');
      const stale=await setup();
      await prisma.ticket.update({where:{id:ticket.id},data:{status:'valid',usedAt:null,qrCodeSecret:generateQrSecret(randomUUID())}});
      const staleReceipt=await stale();
      assert.equal(staleReceipt.outcome,'review');
      assert.equal((await prisma.ticket.findUniqueOrThrow({where:{id:ticket.id}})).status,'valid');
      assert.equal(await prisma.scanLog.count({where:{eventId,result:'valid'}}),1);
      assert.equal((await stale()).id,staleReceipt.id);
    } finally {
      await prisma.eventStaff.deleteMany({where:{eventId:event.id,userId:outsider.id}});
      await prisma.user.delete({where:{id:outsider.id}});
    }
  }finally{
    if(eventId){
      await prisma.offlineConflictReview.deleteMany({where:{receipt:{manifest:{device:{staff:{eventId}}}}}});
      await prisma.offlineScanReceipt.deleteMany({where:{manifest:{device:{staff:{eventId}}}}});
      await prisma.offlineManifestCredential.deleteMany({where:{manifest:{device:{staff:{eventId}}}}});
      await prisma.offlineManifestAudit.deleteMany({where:{device:{staff:{eventId}}}});
      await prisma.offlineDevice.deleteMany({where:{staff:{eventId}}});
      await prisma.scanLog.deleteMany({where:{eventId}});
      await prisma.ticket.deleteMany({where:{eventId}});
      await prisma.event.delete({where:{id:eventId}});
    }
    await prisma.user.delete({where:{id:user.id}});
    await prisma.$disconnect();
  }
});
