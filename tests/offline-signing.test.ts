import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { signOfflineManifest, verifyOfflineManifest } from '../src/lib/offline-signing';

test('offline manifest verifies only with trusted key and unchanged envelope', () => {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const manifest={eventId:'event-1',expiresAt:123456,deviceId:'device-1'};
  const envelope=signOfflineManifest(manifest,'key-1',privateKey);
  const trusted=new Map([['key-1',publicKey]]);
  assert.deepEqual(verifyOfflineManifest(envelope,trusted),manifest);
  assert.throws(()=>verifyOfflineManifest({...envelope,payload:Buffer.from(JSON.stringify({...manifest,eventId:'event-2'})).toString('base64url')},trusted));
  assert.throws(()=>verifyOfflineManifest({...envelope,keyId:'unknown'},trusted));
  assert.throws(()=>verifyOfflineManifest(envelope,new Map([['key-1',generateKeyPairSync('ed25519').publicKey]])));
});
