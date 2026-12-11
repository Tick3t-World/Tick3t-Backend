import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {signRestartGrant,verifyRestartGrant} from '../src/lib/offline-restart-grant';
import {signOfflineManifest} from '../src/lib/offline-signing';
test('restart grant requires trusted signature, exact scope and current validity',()=>{
 const key=generateKeyPairSync('ed25519'),now=Date.now();
 const scope={userId:'user',eventId:'event',staffId:'staff',deviceId:'device',manifestId:randomUUID(),keyFingerprint:'a'.repeat(64)};
 const grant={version:1 as const,...scope,issuedAt:now,expiresAt:now+1800000};
 const keys=new Map([['test',key.publicKey]]);
 const envelope=signRestartGrant(grant,'test',key.privateKey);
 assert.deepEqual(verifyRestartGrant(envelope,keys,scope,now),grant);
 for(const field of Object.keys(scope) as (keyof typeof scope)[])assert.throws(()=>verifyRestartGrant(envelope,keys,{...scope,[field]:'different'},now));
 assert.throws(()=>verifyRestartGrant(envelope,keys,scope,grant.expiresAt));
 assert.throws(()=>verifyRestartGrant(envelope,keys,scope,now-1));
 assert.throws(()=>verifyRestartGrant(envelope,new Map(),scope,now));
 assert.throws(()=>verifyRestartGrant(signOfflineManifest(grant,'test',key.privateKey),keys,scope,now));
 assert.throws(()=>signRestartGrant({...grant,expiresAt:now+1800001},'test',key.privateKey));
});
