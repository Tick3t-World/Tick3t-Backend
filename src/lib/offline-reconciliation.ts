import { z } from 'zod';
import { createPublicKey, verify } from 'node:crypto';

export const offlineScanSchema = z.object({
  manifestId:z.string().uuid(),
  clientScanId:z.string().uuid(),
  credentialHash:z.string().regex(/^[a-f0-9]{64}$/),
  capturedAt:z.number().int().nonnegative().max(8640000000000000),
  signature:z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();
export type OfflineScan = z.infer<typeof offlineScanSchema>;
export function offlineScanBytes(scan: Omit<OfflineScan,'signature'>) {
  return Buffer.from(JSON.stringify(['tick3t:vouch:offline-scan',1,scan.manifestId,scan.clientScanId,scan.credentialHash,scan.capturedAt]),'utf8');
}
export function verifyOfflineScan(input:unknown, publicKeyPem:string):OfflineScan {
  const scan=offlineScanSchema.parse(input);
  const key=createPublicKey(publicKeyPem);
  if(key.asymmetricKeyType!=='ed25519' || !verify(null,offlineScanBytes(scan),key,Buffer.from(scan.signature,'base64url'))) throw new Error('Invalid device scan signature');
  return scan;
}
export function assertSameOfflineScan(scan:OfflineScan, receipt:{credentialHash:string;capturedAt:Date}) {
  if(scan.credentialHash!==receipt.credentialHash || scan.capturedAt!==receipt.capturedAt.getTime()) throw Object.assign(new Error('Scan identifier reused with different data'),{statusCode:409});
}
