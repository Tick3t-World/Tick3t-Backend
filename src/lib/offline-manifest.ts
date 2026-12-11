import { z } from 'zod';
import { createHash, KeyObject } from 'node:crypto';
import { OfflineEnvelope, verifyOfflineManifest } from './offline-signing';

export const MAX_MANIFEST_LIFETIME_MS = 4 * 60 * 60 * 1000;
const identifier = z.string().min(1).max(128);
export const offlineManifestSchema = z.object({
  version: z.literal(1),
  manifestId: z.string().uuid(),
  eventId: identifier,
  staffId: identifier,
  deviceId: identifier,
  issuedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive(),
  credentialHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(100000),
}).strict().superRefine((m, ctx) => {
  if (m.expiresAt <= m.issuedAt || m.expiresAt - m.issuedAt > MAX_MANIFEST_LIFETIME_MS)
    ctx.addIssue({code:z.ZodIssueCode.custom,path:['expiresAt'],message:'Invalid manifest lifetime'});
  if (new Set(m.credentialHashes).size !== m.credentialHashes.length)
    ctx.addIssue({code:z.ZodIssueCode.custom,path:['credentialHashes'],message:'Duplicate credentials'});
});
export type OfflineManifest = z.infer<typeof offlineManifestSchema>;

export function hashAdmissionCredential(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function verifyScopedManifest(envelope: OfflineEnvelope, keys: ReadonlyMap<string, KeyObject>,
  scope: {eventId:string;staffId:string;deviceId:string}, now = Date.now()): OfflineManifest {
  const manifest = offlineManifestSchema.parse(verifyOfflineManifest(envelope, keys));
  if (manifest.eventId !== scope.eventId || manifest.staffId !== scope.staffId || manifest.deviceId !== scope.deviceId)
    throw new Error('Manifest scope mismatch');
  if (!Number.isSafeInteger(now) || now < manifest.issuedAt || now >= manifest.expiresAt)
    throw new Error('Manifest outside validity window');
  return manifest;
}
