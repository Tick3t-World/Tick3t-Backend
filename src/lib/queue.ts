/**
 * BullMQ queue/worker setup — fully optional when Redis is not configured.
 *
 * Queues and workers are only instantiated when REDIS_URL is present.
 * Dispatch functions degrade gracefully (warn + no-op) without Redis,
 * so the server boots and serves all non-queue routes in environments
 * where Redis has not been provisioned yet (e.g. Task #1 / local dev).
 */
import { config } from '../config';

type Queue = import('bullmq').Queue;
type Worker = import('bullmq').Worker;

const redisConfigured = !!process.env.REDIS_URL;

function getConnection() {
  const url = new URL(config.redis.url);
  const database = url.pathname.slice(1);
  if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname || !/^\d*$/.test(database)) {
    throw new Error('REDIS_URL must be a redis:// or rediss:// URL with an optional numeric database');
  }
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port || '6379'),
    db: Number(database),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

// ─── Queue instances (only created when Redis is available) ───────────────────

let _emailQueue: Queue | null = null;
let _tonMintQueue: Queue | null = null;
let _webhookQueue: Queue | null = null;

function emailQueue(): Queue | null {
  if (!redisConfigured) return null;
  if (!_emailQueue) {
    const { Queue } = require('bullmq');
    _emailQueue = new Queue('email', { connection: getConnection() });
  }
  return _emailQueue;
}

function tonMintQueue(): Queue | null {
  if (!redisConfigured) return null;
  if (!_tonMintQueue) {
    const { Queue } = require('bullmq');
    _tonMintQueue = new Queue('ton-mint', { connection: getConnection() });
  }
  return _tonMintQueue;
}

function webhookQueue(): Queue | null {
  if (!redisConfigured) return null;
  if (!_webhookQueue) {
    const { Queue } = require('bullmq');
    _webhookQueue = new Queue('webhook', { connection: getConnection() });
  }
  return _webhookQueue;
}

// ─── Dispatch helpers (no-op gracefully without Redis) ────────────────────────

export async function dispatchEmail(data: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}) {
  const q = emailQueue();
  if (!q) { console.warn('[Queue] Redis not configured — email not dispatched'); return false; }
  await q.add('send', data, { attempts: 3, backoff: { type: 'exponential', delay: 2000 } });
  return true;
}

// Stable job identity prevents duplicate initial gift notifications on callback retries.
export async function dispatchGiftNotification(giftId: string, data: { to: string; subject: string; html: string; text?: string }) {
  const q = emailQueue();
  if (!q) return { queued: false };
  await q.add('send', data, { jobId: 'gift-initial-' + giftId, attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: false, removeOnFail: false });
  return { queued: true };
}

export async function dispatchTonMint(data: {
  ticketId: string;
  ownerWalletAddress: string;
  metadataUri: string;
}) {
  const q = tonMintQueue();
  if (!q) { console.warn('[Queue] Redis not configured — TON mint not dispatched'); return; }
  await q.add('mint', data, { attempts: 5, backoff: { type: 'exponential', delay: 5000 } });
}

export async function dispatchWebhook(data: {
  webhookId: string;
  eventType: string;
  payload: Record<string, unknown>;
}) {
  const q = webhookQueue();
  if (!q) { console.warn('[Queue] Redis not configured — webhook not dispatched'); return; }
  await q.add('deliver', data, { attempts: 5, backoff: { type: 'exponential', delay: 3000 } });
}

// ─── Workers (only started when Redis is available) ───────────────────────────

export function startWorkers(): void {
  if (!redisConfigured) {
    console.log('[Queue] Redis not configured — workers disabled (set REDIS_URL to enable)');
    return;
  }

  const { Worker } = require('bullmq') as typeof import('bullmq');
  const conn = getConnection();

  new Worker('email', async (job) => {
    const { sendEmail } = await import('./email');
    await sendEmail(job.data);
  }, { connection: conn });

  new Worker('ton-mint', async (job) => {
    const { mintTicketNft } = await import('./ton');
    const { ticketId, ownerWalletAddress, metadataUri } = job.data as {
      ticketId: string;
      ownerWalletAddress: string;
      metadataUri: string;
    };
    const result = await mintTicketNft({ ticketId, ownerWalletAddress, metadataUri });

    // Write NFT address directly to the database — no HTTP endpoint needed
    const prisma = (await import('./prisma')).default;
    await prisma.ticket.update({
      where: { id: ticketId },
      data: { tonNftAddress: result.nftAddress, tonTxHash: result.txHash },
    });
  }, { connection: conn });

  new Worker('webhook', async (job) => {
    const { deliverWebhook } = await import('../services/developer.service');
    await deliverWebhook(job.data);
  }, { connection: conn });

  // Database reconciliation survives process restarts and does not rely on a
  // browser timer. A stable notification job ID deduplicates across workers.
  let reconciling = false;
  const reconcile = async () => {
    if (reconciling) return;
    reconciling = true;
    try {
      const { reconcileScheduledGiftDelivery } = await import('../services/scheduled-gift-delivery.service');
      await reconcileScheduledGiftDelivery();
    } catch {
      console.warn('[Queue] Scheduled gift reconciliation failed');
    } finally { reconciling = false; }
  };
  const timer = setInterval(() => void reconcile(), 60_000);
  timer.unref();
  void reconcile();

  console.log('[Queue] Workers started');
}
