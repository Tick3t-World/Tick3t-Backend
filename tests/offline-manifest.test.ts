import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { signOfflineManifest } from '../src/lib/offline-signing';
import { hashAdmissionCredential, verifyScopedManifest, MAX_MANIFEST_LIFETIME_MS } from '../src/lib/offline-manifest';

test('manifest enforces event, staff, device, time and unique credential hashes', () => {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const keys=new Map([['k1',publicKey]]);
  const scope={eventId:'event',staffId:'staff',deviceId:'device'};
  const m={version:1,manifestId:randomUUID(),...scope,issuedAt:1000,expiresAt:2000,credentialHashes:[hashAdmissionCredential('test-payload')]};
  const signed=signOfflineManifest(m,'k1',privateKey);
  assert.deepEqual(verifyScopedManifest(signed,keys,scope,1500),m);
  for(const field of ['eventId','staffId','deviceId'] as const) assert.throws(()=>verifyScopedManifest(signed,keys,{...scope,[field]:'other'},1500));
  for(const time of [999,2000,NaN]) assert.throws(()=>verifyScopedManifest(signed,keys,scope,time));
  for(const invalid of [{...m,expiresAt:1001+MAX_MANIFEST_LIFETIME_MS},{...m,credentialHashes:[...m.credentialHashes,...m.credentialHashes]},{...m,credentialHashes:['raw-ticket']}]) assert.throws(()=>verifyScopedManifest(signOfflineManifest(invalid,'k1',privateKey),keys,scope,1500));
});
