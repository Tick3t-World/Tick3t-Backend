import { sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
const id=z.string().min(1).max(128);
export const restartGrantSchema=z.object({
 version:z.literal(1),userId:id,eventId:id,staffId:id,deviceId:id,
 manifestId:z.string().uuid(),keyFingerprint:z.string().regex(/^[a-f0-9]{64}$/),
 issuedAt:z.number().int().nonnegative(),expiresAt:z.number().int().positive()
}).strict().refine(g=>g.expiresAt>g.issuedAt&&g.expiresAt-g.issuedAt<=30*60*1000);
export type RestartGrant=z.infer<typeof restartGrantSchema>;
const envelopeSchema=z.object({version:z.literal(1),keyId:z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),payload:z.string().max(4096),signature:z.string().regex(/^[A-Za-z0-9_-]{86}$/)}).strict();
const bytes=(keyId:string,payload:string)=>Buffer.from(JSON.stringify(['tick3t:vouch:restart-grant',1,keyId,payload]));
// Internal contract only. Issuance requires fresh device proof and active staff
// authorization; mobile restoration additionally requires a trusted time source.
export function signRestartGrant(input:RestartGrant,keyId:string,key:KeyObject){
 const grant=restartGrantSchema.parse(input);
 if(key.type!=='private'||key.asymmetricKeyType!=='ed25519')throw new Error('Invalid signing key');
 const payload=Buffer.from(JSON.stringify(grant)).toString('base64url');
 return envelopeSchema.parse({version:1,keyId,payload,signature:sign(null,bytes(keyId,payload),key).toString('base64url')});
}
export function verifyRestartGrant(input:unknown,keys:ReadonlyMap<string,KeyObject>,scope:Pick<RestartGrant,'userId'|'eventId'|'staffId'|'deviceId'|'manifestId'|'keyFingerprint'>,now:number){
 const e=envelopeSchema.parse(input),key=keys.get(e.keyId);
 if(!key||key.type!=='public'||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes(e.keyId,e.payload),key,Buffer.from(e.signature,'base64url')))throw new Error('Untrusted restart grant');
 const g=restartGrantSchema.parse(JSON.parse(Buffer.from(e.payload,'base64url').toString('utf8')));
 for(const field of ['userId','eventId','staffId','deviceId','manifestId','keyFingerprint'] as const)if(g[field]!==scope[field])throw new Error('Restart grant scope mismatch');
 if(!Number.isSafeInteger(now)||now<g.issuedAt||now>=g.expiresAt)throw new Error('Restart grant expired or not yet valid');
 return g;
}
