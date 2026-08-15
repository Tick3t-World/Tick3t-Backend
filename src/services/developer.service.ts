import { createHash, createHmac, randomBytes } from 'crypto';
import prisma from '../lib/prisma';
import { validateWebhookUrl, resolveAndValidateUrl, pinnedFetch } from '../lib/ssrf';

// ─── API Keys ─────────────────────────────────────────────────────────────────

export async function createApiKey(userId: string, name: string, scopes: string[]) {
  const rawKey = `tk3_live_sk_${randomBytes(24).toString('hex')}`;
  const prefix = rawKey.substring(0, 8);
  const keyHash = createHash('sha256').update(rawKey).digest('hex');

  const apiKey = await prisma.apiKey.create({
    data: { userId, name, keyPrefix: prefix, keyHash, scopesJson: scopes },
  });

  return { ...apiKey, rawKey }; // rawKey only returned once
}

export async function listApiKeys(userId: string) {
  return prisma.apiKey.findMany({
    where: { userId },
    select: { id: true, name: true, keyPrefix: true, scopesJson: true, isActive: true, lastUsedAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
}

export async function revokeApiKey(keyId: string, userId: string) {
  const key = await prisma.apiKey.findUnique({ where: { id: keyId } });
  if (!key || key.userId !== userId) throw Object.assign(new Error('Not found'), { statusCode: 404 });
  return prisma.apiKey.update({ where: { id: keyId }, data: { isActive: false } });
}

// ─── Webhooks ─────────────────────────────────────────────────────────────────

export async function createWebhook(userId: string, input: {
  url: string;
  events: string[];
  eventId?: string;
}) {
  validateWebhookUrl(input.url); // SSRF guard

  // Generate a 32-byte random signing key. The raw key is returned once to the caller
  // so they can verify HMAC-SHA256 signatures on incoming webhook deliveries.
  // We store the raw key in secretHash (field name is a legacy misnomer — it holds the key itself).
  const secret = randomBytes(32).toString('hex');

  const webhook = await prisma.webhook.create({
    data: {
      userId,
      url: input.url,
      eventsJson: input.events,
      eventId: input.eventId,
      secretHash: secret, // raw signing key — used for HMAC-SHA256 at delivery time
    },
  });

  return { ...webhook, secret }; // secret returned exactly once; store it securely
}

export async function listWebhooks(userId: string) {
  return prisma.webhook.findMany({
    where: { userId },
    select: {
      // Exclude secretHash — the raw signing key is returned exactly once at creation
      id: true, userId: true, url: true, eventsJson: true, isActive: true,
      eventId: true, createdAt: true,
      event: { select: { title: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function updateWebhook(webhookId: string, userId: string, input: {
  url?: string;
  events?: string[];
  isActive?: boolean;
}) {
  if (input.url) validateWebhookUrl(input.url); // SSRF guard on URL changes

  const wh = await prisma.webhook.findUnique({ where: { id: webhookId } });
  if (!wh || wh.userId !== userId) throw Object.assign(new Error('Not found'), { statusCode: 404 });
  return prisma.webhook.update({ where: { id: webhookId }, data: input });
}

export async function deleteWebhook(webhookId: string, userId: string) {
  const wh = await prisma.webhook.findUnique({ where: { id: webhookId } });
  if (!wh || wh.userId !== userId) throw Object.assign(new Error('Not found'), { statusCode: 404 });
  return prisma.webhook.delete({ where: { id: webhookId } });
}

export async function getWebhookDeliveries(webhookId: string, userId: string) {
  const wh = await prisma.webhook.findUnique({ where: { id: webhookId } });
  if (!wh || wh.userId !== userId) throw Object.assign(new Error('Not found'), { statusCode: 404 });
  return prisma.webhookDelivery.findMany({
    where: { webhookId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}

// ─── Webhook delivery (called by queue worker) ───────────────────────────────

export async function deliverWebhook(data: {
  webhookId: string;
  eventType: string;
  payload: Record<string, unknown>;
}) {
  const webhook = await prisma.webhook.findUnique({ where: { id: data.webhookId } });
  if (!webhook || !webhook.isActive) return;

  // Stage-2 SSRF guard: DNS-resolve and pin to validated IP.
  // resolveAndValidateUrl checks every A/AAAA record; returns the first safe IP.
  // pinnedFetch then connects directly to that IP (never re-resolves DNS) and
  // refuses all redirects — together they defeat DNS rebinding and redirect bypass.
  let resolvedIp: string;
  try { resolvedIp = await resolveAndValidateUrl(webhook.url); } catch { return; }

  const delivery = await prisma.webhookDelivery.create({
    data: { webhookId: data.webhookId, payloadJson: data.payload as any, status: 'pending' },
  });

  const body = JSON.stringify({ type: data.eventType, data: data.payload, deliveredAt: new Date().toISOString() });
  // Standard HMAC-SHA256 signature — consumers verify with:
  //   HMAC-SHA256(signingSecret, rawBody).digest('hex')
  const signature = createHmac('sha256', webhook.secretHash).update(body).digest('hex');

  try {
    const res = await pinnedFetch({
      url: webhook.url,
      resolvedIp,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tick3t-Signature': `sha256=${signature}`,
        'X-Tick3t-Event': data.eventType,
      },
      body,
      timeoutMs: 10_000,
    });

    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: res.statusCode >= 200 && res.statusCode < 300 ? 'delivered' : 'failed',
        responseCode: res.statusCode,
        responseBody: res.body,
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
      },
    });
  } catch (err: any) {
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: 'failed',
        responseBody: err.message,
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
      },
    });
    throw err; // allows BullMQ to retry
  }
}
