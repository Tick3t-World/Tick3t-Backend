import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { registerOfflineDevice, createDeviceChallenge, revokeOfflineDevice } from '../../services/offline-device.service';
import { issueOfflineManifest } from '../../services/offline-manifest.service';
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
  app.post('/devices/revoke',async request=>{
    const body=scope.parse(request.body);
    return revokeOfflineDevice(body.eventId,request.user!.sub,body.deviceId);
  });
}
