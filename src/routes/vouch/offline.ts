import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { registerOfflineDevice, createDeviceChallenge, revokeOfflineDevice } from '../../services/offline-device.service';
import { issueRestartGrant } from '../../services/offline-restart.service';
import { issueOfflineManifest } from '../../services/offline-manifest.service';
import { listOfflineConflicts, resolveOfflineConflict } from '../../services/offline-review.service';
import { reconcileOfflineScan } from '../../services/offline-reconciliation.service';
import { offlineScanSchema } from '../../lib/offline-reconciliation';
import { loadOfflineVerificationKeys } from '../../lib/offline-trust';
import { loadOfflineSigningKey } from '../../lib/offline-signing';

export default async function offlineRoutes(app: FastifyInstance) {
  // Intentionally not mounted until integration and reconciliation tests pass.
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', async (_request,reply) => {
    if(process.env.VOUCH_OFFLINE_ENABLED!=='true') return reply.code(503).send({error:'Offline admission unavailable'});
    reply.header('Cache-Control','no-store');
  });
  const scope=z.object({eventId:z.string().min(1).max(128),deviceId:z.string().min(1).max(128)});
  app.post('/devices',async(request,reply)=>{
    const body=z.object({eventId:z.string().min(1).max(128),publicKeyPem:z.string().max(2048)}).parse(request.body);
    return reply.code(201).send(await registerOfflineDevice(body.eventId,request.user!.sub,body.publicKeyPem));
  });
  app.post('/challenges',async request=>{
    const body=scope.parse(request.body);
    return createDeviceChallenge(body.eventId,request.user!.sub,body.deviceId);
  });
  app.post('/manifests',async(request,reply)=>{
    const body=scope.extend({challengeId:z.string().min(1).max(128),signature:z.string().length(86)}).parse(request.body);
    const pem=process.env.VOUCH_OFFLINE_PRIVATE_KEY;
    const keyId=process.env.VOUCH_OFFLINE_KEY_ID;
    if(!pem || !keyId) return reply.code(503).send({error:'Offline signing unavailable'});
    const {privateKey}=loadOfflineSigningKey(pem);
    return issueOfflineManifest({...body,userId:request.user!.sub},{privateKey,keyId},{challengeId:body.challengeId,signature:body.signature});
  });
  app.post('/restart-grants',async(request,reply)=>{
    if(process.env.VOUCH_OFFLINE_RESTART_ENABLED!=='true')return reply.code(503).send({error:'Offline restart unavailable'});
    const body=scope.extend({manifestId:z.string().uuid(),challengeId:z.string().min(1).max(128),signature:z.string().regex(/^[A-Za-z0-9_-]{86}$/)}).strict().parse(request.body);
    const pem=process.env.VOUCH_OFFLINE_PRIVATE_KEY,keyId=process.env.VOUCH_OFFLINE_KEY_ID;
    if(!pem||!keyId)return reply.code(503).send({error:'Offline signing unavailable'});
    const {privateKey}=loadOfflineSigningKey(pem);
    return issueRestartGrant({...body,userId:request.user!.sub},{challengeId:body.challengeId,signature:body.signature},{privateKey,keyId});
  });
  app.post('/reconcile',{bodyLimit:12*1024*1024},async(request,reply)=>{
    const body=z.object({
      envelope:z.object({version:z.literal(1),keyId:z.string().max(64),payload:z.string().max(10000000),signature:z.string().length(86)}).strict(),
      scans:z.array(offlineScanSchema).min(1).max(100)
    }).strict().parse(request.body);
    const keys=loadOfflineVerificationKeys(process.env);
    if(!keys.size) return reply.code(503).send({error:'Offline verification unavailable'});
    const results=[];
    for(const scan of body.scans){
      try{
        const receipt=await reconcileOfflineScan(request.user!.sub,scan.manifestId,body.envelope,scan,keys);
        results.push({clientScanId:scan.clientScanId,receiptId:receipt.id,outcome:receipt.outcome,reason:receipt.reason});
      }catch(error){
        request.log.warn({clientScanId:scan.clientScanId},'Offline reconciliation unsuccessful');
        results.push({clientScanId:scan.clientScanId,outcome:'unconfirmed',reason:'Reconciliation unsuccessful; retain record for review or retry'});
      }
    }
    return {results};
  });
  app.get('/events/:eventId/conflicts',async request=>{
    const {eventId}=z.object({eventId:z.string().min(1).max(128)}).parse(request.params);
    const query=z.object({limit:z.coerce.number().int().min(1).max(100).default(50),cursor:z.string().max(128).optional()}).parse(request.query);
    return listOfflineConflicts(eventId,request.user!.sub,query.limit,query.cursor);
  });
  app.post('/events/:eventId/conflicts/:receiptId/review',async(request,reply)=>{
    const {eventId,receiptId}=z.object({eventId:z.string().min(1).max(128),receiptId:z.string().min(1).max(128)}).parse(request.params);
    const body=z.object({decision:z.enum(['acknowledged','escalated','denied']),notes:z.string().trim().min(5).max(1000)}).strict().parse(request.body);
    return reply.code(201).send(await resolveOfflineConflict(eventId,request.user!.sub,receiptId,body.decision,body.notes));
  });
  app.post('/devices/revoke',async request=>{
    const body=scope.parse(request.body);
    return revokeOfflineDevice(body.eventId,request.user!.sub,body.deviceId);
  });
}
