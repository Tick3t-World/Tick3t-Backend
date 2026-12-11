import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { loadOfflineVerificationKeys } from '../src/lib/offline-trust';
import { signOfflineManifest, verifyOfflineManifest } from '../src/lib/offline-signing';

test('rotation preserves historical verification without retired private keys',()=>{
 const old=generateKeyPairSync('ed25519'),current=generateKeyPairSync('ed25519');
 const oldPem=old.publicKey.export({type:'spki',format:'pem'}).toString();
 const env={VOUCH_OFFLINE_HISTORICAL_PUBLIC_KEYS:JSON.stringify({old:oldPem}),VOUCH_OFFLINE_KEY_ID:'current',VOUCH_OFFLINE_PRIVATE_KEY:current.privateKey.export({type:'pkcs8',format:'pem'}).toString()};
 const keys=loadOfflineVerificationKeys(env);
 const manifest={eventId:'test'};
 for(const [id,key] of [['old',old.privateKey],['current',current.privateKey]] as const)assert.deepEqual(verifyOfflineManifest(signOfflineManifest(manifest,id,key),keys),manifest);
 assert.throws(()=>loadOfflineVerificationKeys({...env,VOUCH_OFFLINE_KEY_ID:'old'}));
 assert.throws(()=>loadOfflineVerificationKeys({...env,VOUCH_OFFLINE_PRIVATE_KEY:undefined}));
 assert.throws(()=>loadOfflineVerificationKeys({...env,VOUCH_OFFLINE_HISTORICAL_PUBLIC_KEYS:'[]'}));
 assert.throws(()=>loadOfflineVerificationKeys({...env,VOUCH_OFFLINE_HISTORICAL_PUBLIC_KEYS:JSON.stringify({old:old.privateKey.export({type:'pkcs8',format:'pem'}).toString()})}));
 const retired=loadOfflineVerificationKeys({...env,VOUCH_OFFLINE_HISTORICAL_PUBLIC_KEYS:'{}'});
 assert.throws(()=>verifyOfflineManifest(signOfflineManifest(manifest,'old',old.privateKey),retired));
});
