import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { offlineScanBytes, verifyOfflineScan, assertSameOfflineScan } from '../src/lib/offline-reconciliation';

test('offline scan signature binds manifest, scan ID, credential and capture time',()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pem=publicKey.export({type:'spki',format:'pem'}).toString();
  const input={manifestId:randomUUID(),clientScanId:randomUUID(),credentialHash:'a'.repeat(64),capturedAt:123456};
  const scan={...input,signature:sign(null,offlineScanBytes(input),privateKey).toString('base64url')};
  assert.deepEqual(verifyOfflineScan(scan,pem),scan);
  for(const changed of [{manifestId:randomUUID()},{clientScanId:randomUUID()},{credentialHash:'b'.repeat(64)},{capturedAt:123457}]) assert.throws(()=>verifyOfflineScan({...scan,...changed},pem));
  assert.throws(()=>verifyOfflineScan(scan,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}).toString()));
  assert.doesNotThrow(()=>assertSameOfflineScan(scan,{credentialHash:scan.credentialHash,capturedAt:new Date(scan.capturedAt)}));
  assert.throws(()=>assertSameOfflineScan(scan,{credentialHash:'b'.repeat(64),capturedAt:new Date(scan.capturedAt)}));
  assert.throws(()=>assertSameOfflineScan(scan,{credentialHash:scan.credentialHash,capturedAt:new Date(scan.capturedAt+1)}));
});
