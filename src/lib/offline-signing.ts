import { createPrivateKey, createPublicKey, sign, verify, KeyObject } from 'node:crypto';

export interface OfflineEnvelope {
  version: 1;
  keyId: string;
  payload: string;
  signature: string;
}

function signingBytes(keyId: string, payload: string): Buffer {
  return Buffer.from(JSON.stringify(['tick3t:vouch:offline-manifest', 1, keyId, payload]), 'utf8');
}

export function signOfflineManifest(manifest: unknown, keyId: string, privateKey: KeyObject): OfflineEnvelope {
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 private key required');
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(keyId)) throw new Error('Invalid key ID');
  const payload = Buffer.from(JSON.stringify(manifest), 'utf8').toString('base64url');
  return { version: 1, keyId, payload, signature: sign(null, signingBytes(keyId, payload), privateKey).toString('base64url') };
}

export function verifyOfflineManifest(envelope: OfflineEnvelope, trustedKeys: ReadonlyMap<string, KeyObject>): unknown {
  if (envelope.version !== 1) throw new Error('Unsupported manifest version');
  const key = trustedKeys.get(envelope.keyId);
  if (!key || key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') throw new Error('Untrusted signing key');
  if (!verify(null, signingBytes(envelope.keyId, envelope.payload), key, Buffer.from(envelope.signature, 'base64url'))) throw new Error('Invalid manifest signature');
  return JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8'));
}

export function loadOfflineSigningKey(pem: string) {
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required');
  return { privateKey, publicKey: createPublicKey(privateKey) };
}
