import { createPublicKey, KeyObject } from 'node:crypto';
import { loadOfflineSigningKey } from './offline-signing';

export function loadOfflineVerificationKeys(env:NodeJS.ProcessEnv):ReadonlyMap<string,KeyObject>{
 const keys=new Map<string,KeyObject>();
 const raw:unknown=JSON.parse(env.VOUCH_OFFLINE_HISTORICAL_PUBLIC_KEYS || '{}');
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid historical key registry');
 for(const [id,pem] of Object.entries(raw)){
  if(!/^[A-Za-z0-9_-]{1,64}$/.test(id)||typeof pem!=='string'||pem.length>2048||!pem.startsWith('-----BEGIN PUBLIC KEY-----'))throw new Error('Invalid historical key');
  const key=createPublicKey(pem);
  if(key.asymmetricKeyType!=='ed25519')throw new Error('Ed25519 public key required');
  keys.set(id,key);
 }
 const id=env.VOUCH_OFFLINE_KEY_ID,pem=env.VOUCH_OFFLINE_PRIVATE_KEY;
 if(id||pem){
  if(!id||!pem||!/^[A-Za-z0-9_-]{1,64}$/.test(id)||keys.has(id))throw new Error('Invalid active key configuration');
  keys.set(id,loadOfflineSigningKey(pem).publicKey);
 }
 return keys;
}
