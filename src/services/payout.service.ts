import { createHash } from 'node:crypto';
import { Prisma, type Payout } from '@prisma/client';
/**
 * Payout service — balance ledger and payout management for organisers and resellers.
 *
 * Model:
 *  - Every confirmed Payment where recipientId is set contributes recipientAmount
 *    to that user's "earned" balance.
 *  - Every non-failed Payout where recipientId matches reduces the available balance.
 *  - availableBalance = earned − reserved (pending/processing/completed payouts)
 */

import prisma from '../lib/prisma';
import { prepareTonPayout, broadcastTonPayout } from '../lib/ton';

function configuredTonRate() {
  const rate = process.env.TON_PER_USD?.trim();
  if (!rate || !/^\d{1,10}(?:\.\d{1,9})?$/.test(rate) || !/[1-9]/.test(rate)) {
    throw Object.assign(new Error('TON payouts are currently unavailable'), { statusCode: 503 });
  }
  const [whole, fraction = ''] = rate.split('.');
  return BigInt(whole + fraction.padEnd(9, '0'));
}

export function payoutNanotons(currency: string, amount: string) {
  if (currency !== 'USD' || !/^\d+\.\d{2}$/.test(amount)) {
    throw Object.assign(new Error('Invalid USD payout'), { statusCode: 400 });
  }
  const cents = BigInt(amount.replace('.', ''));
  const value = (cents * configuredTonRate() + 50n) / 100n;
  if (value <= 0n) throw Object.assign(new Error('Payout too small'), { statusCode: 400 });
  return value;
}

const PLATFORM_FEE_RATE = 0.05; // 5%

// ─── Fee calculation helpers (exported for use in payment/marketplace services) ──

export function calculateFeeBreakdown(grossAmount: number): {
  platformFeeAmount: number;
  recipientAmount: number;
} {
  const platformFeeAmount = Math.round(grossAmount * PLATFORM_FEE_RATE * 100) / 100;
  const recipientAmount = Math.round((grossAmount - platformFeeAmount) * 100) / 100;
  return { platformFeeAmount, recipientAmount };
}

// ─── Balance query ────────────────────────────────────────────────────────────

// Use one consistent snapshot for display and for the reservation decision.
async function readBalance(tx: Prisma.TransactionClient, userId: string) {
  const earnedAgg = await tx.payment.aggregate({
    where: { recipientId: userId, currency: 'USD', status: 'completed' },
    _sum: { recipientAmount: true },
  });
  const groups = await tx.payout.groupBy({
    by: ['status'], where: { recipientId: userId, currency: 'USD' },
    _count: { _all: true }, _sum: { amount: true },
  });
  const earned = earnedAgg._sum.recipientAmount ?? new Prisma.Decimal(0);
  let reserved = new Prisma.Decimal(0);
  let pending = new Prisma.Decimal(0);
  let count = 0;
  for (const row of groups) {
    count += row._count._all;
    const amount = row._sum.amount ?? 0;
    if (row.status !== 'failed') reserved = reserved.plus(amount);
    if (row.status === 'pending' || row.status === 'processing') pending = pending.plus(amount);
  }
  // Include failed requests in the sequence so returning funds never reuses a key.
  const requestKey = createHash('sha256')
    .update(JSON.stringify(['payout-v1', userId, 'USD', earned.toFixed(2), reserved.toFixed(2), count]))
    .digest('hex');
  return {
    earned: earned.toNumber(), reserved: reserved.toNumber(), pending: pending.toNumber(),
    available: Math.max(0, earned.minus(reserved).toNumber()), currency: 'USD', requestKey,
  };
}

export function getBalance(userId: string) {
  return prisma.$transaction(tx => readBalance(tx, userId), { isolationLevel: 'RepeatableRead' });
}

// Receipts deliberately omit bank instructions, which are used only to process the payout.
function receipt(row: Payout) {
  const { id, amount, currency, method, status, requestedAt, processedAt, requestKey } = row;
  return { id, amount: amount.toFixed(2), currency, method, status, requestedAt, processedAt, requestKey };
}

export function getPayoutHistory(userId: string) {
  return prisma.$transaction(async tx => {
    const payouts = await tx.payout.findMany({
      where: { recipientId: userId }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], take: 50,
    });
    return { payouts: payouts.map(receipt), balance: await readBalance(tx, userId) };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function requestPayout(userId: string, input: {
  amount: number;
  method: 'ton_wallet' | 'bank_transfer';
  notes?: string;
  requestKey: string;
}) {
  const { amount, method, requestKey, notes } = input;
  const conflict = (message: string) => Object.assign(new Error(message), { statusCode: 409 });
  const reserve = () => prisma.$transaction(async tx => {
    const prior = await tx.payout.findUnique({
      where: { recipientId_requestKey: { recipientId: userId, requestKey } },
    });
    if (prior) {
      if (!prior.amount.eq(amount) || prior.method !== method || prior.notes !== (notes ?? null)) {
        throw conflict('This balance was already used for a different request. Review your payouts.');
      }
      return receipt(prior);
    }
    const balance = await readBalance(tx, userId);
    if (balance.requestKey !== requestKey) throw conflict('Balance changed. Review your available earnings.');
    const organizer = await tx.organizerProfile.findUnique({ where: { id: userId } });
    if (method === 'ton_wallet') {
      configuredTonRate();
      const profile = await tx.profile.findUnique({ where: { id: userId } });
      if (!profile?.tonWalletAddress && !organizer?.tonWalletAddress) {
        throw Object.assign(new Error('Add a TON wallet address before requesting a payout'), { statusCode: 400 });
      }
    }
    if (amount <= 0 || amount > balance.available) {
      throw Object.assign(new Error('Enter an amount within your available balance'), { statusCode: 400 });
    }
    return receipt(await tx.payout.create({
      data: { recipientId: userId, recipientType: organizer ? 'organizer' : 'seller',
        amount, method, requestKey, notes, currency: 'USD', status: 'pending' },
    }));
  }, { isolationLevel: 'Serializable' });

  // Concurrent submissions may collide at the unique index or at commit. Re-read
  // the winner in a fresh transaction before deciding whether this is a replay.
  for (let attempt = 0; ; attempt++) {
    try { return await reserve(); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002', 'P2034'].includes(error.code)) throw error;
      if (attempt >= 2) throw conflict('Payout balance changed. Check your requests before trying again.');
    }
  }
}

// ─── Process a payout (admin action) ─────────────────────────────────────────
// TON payout flow uses a durable two-phase pattern:
//   1. Atomic claim: conditional updateMany(WHERE status=pending) → processing.
//      A count of 0 means another request already claimed it — abort.
//   2. Pre-save txHash BEFORE broadcasting so it survives a subsequent DB failure.
//   3. Broadcast cell to TON network.
//   4. Mark completed.
//   If step 3 fails: payout is reverted to 'failed'; txHash in DB enables reconciliation.
//   If step 4 fails: payout stays 'processing' with tonTxHash; admin can verify on-chain
//      and call mark_completed with the same reference.

export async function processPayout(payoutId: string, input: {
  action: 'approve_ton' | 'mark_processing' | 'mark_completed' | 'mark_failed';
  reference?: string;
}) {
  if (input.action === 'approve_ton') {
    // Fetch with wallet info before claiming, so we can validate inputs first
    const payout = await prisma.payout.findUnique({
      where: { id: payoutId },
      include: { recipient: { include: { profile: true, organizerProfile: true } } },
    });
    if (!payout) throw Object.assign(new Error('Payout not found'), { statusCode: 404 });
    if (payout.method !== 'ton_wallet') {
      throw Object.assign(new Error('Payout method is not TON'), { statusCode: 400 });
    }

    // If already processing with a recorded txHash, return idempotently (admin page-refresh safe)
    if (payout.status === 'processing' && payout.tonTxHash) {
      return payout;
    }
    if (payout.status === 'completed') {
      throw Object.assign(new Error('Payout already completed'), { statusCode: 409 });
    }
    if (payout.status === 'failed') {
      throw Object.assign(new Error("Payout is marked failed — change status to 'pending' before retrying"), { statusCode: 409 });
    }

    const walletAddress =
      payout.recipient.profile?.tonWalletAddress ??
      (payout.recipient.organizerProfile as any)?.tonWalletAddress;
    if (!walletAddress) {
      throw Object.assign(new Error('Recipient has no TON wallet address'), { statusCode: 400 });
    }

    const nanotons = payoutNanotons(payout.currency, payout.amount.toFixed(2));

    // Phase 2 — Acquire an exclusive advisory lock on the minter wallet.
    // All approve_ton calls share a single advisory lock key so that seqno
    // reads and broadcasts are serialized globally.  Without this, concurrent
    // approvals for different payouts can both read the same seqno, sign two
    // transfers with that seqno, and only one executes on-chain while both
    // mark themselves completed.
    //
    // Key: 0x5449434b334954 ("TICK3IT") — arbitrary stable constant.
    const TON_MINTER_LOCK = BigInt('0x5449434b334954');
    await prisma.$executeRaw`SELECT pg_advisory_lock(${TON_MINTER_LOCK})`;

    try {
      // Phase 3 — Build transfer cell inside the lock (reads current seqno from chain)
      const { txHash, _cell, _wallet } = await prepareTonPayout({
        toAddress: walletAddress,
        nanotons,
        memo: `Tick3t payout #${payoutId.slice(-8)}`,
      });

      // Phase 4 — Atomic claim + pre-save txHash, both inside the lock.
      // Using the conditional updateMany pattern so only 'pending' payouts proceed.
      const claimed = await prisma.payout.updateMany({
        where: { id: payoutId, status: 'pending' },
        data: { status: 'processing', tonTxHash: txHash },
      });
      if (claimed.count === 0) {
        const current = await prisma.payout.findUnique({ where: { id: payoutId } });
        if (current?.status === 'processing' && current?.tonTxHash) return current; // idempotent
        throw Object.assign(
          new Error(`Could not claim payout: current status is '${current?.status}'`),
          { statusCode: 409 }
        );
      }

      // Phase 5 — Broadcast (still inside the lock so no concurrent seqno collision)
      try {
        await broadcastTonPayout(_cell, _wallet);
      } catch (err: any) {
        // Do NOT mark failed on a broadcast exception: the TON node may have
        // accepted the message before the connection dropped.  Marking it failed
        // would release the reserved balance and allow a double-payout.
        // The payout remains 'processing' with tonTxHash for on-chain reconciliation.
        throw Object.assign(
          new Error(
            `TON broadcast error — payout kept in 'processing' (txHash: ${txHash}). ` +
            `Verify on-chain before marking completed or failed. Error: ${err.message}`
          ),
          { statusCode: 502 }
        );
      }

      // Phase 6 — Leave as 'processing' with txHash stored.
      // Submission ≠ on-chain confirmation. Admin must call mark_completed
      // (with the txHash as reference) after verifying the transaction is finalized.
      // If this update fails the record already has tonTxHash in 'processing' —
      // no information is lost.
      return await prisma.payout.update({
        where: { id: payoutId },
        data: { reference: txHash },
      });
    } finally {
      await prisma.$executeRaw`SELECT pg_advisory_unlock(${TON_MINTER_LOCK})`;
    }
  }

  // ── Bank transfer / manual status transitions ────────────────────────────
  const next = input.action === 'mark_completed' ? 'completed'
    : input.action === 'mark_failed' ? 'failed' : 'processing';
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM payouts WHERE id = ${payoutId} FOR UPDATE`;
    const payout = await tx.payout.findUnique({ where: { id: payoutId } });
    if (!payout) throw Object.assign(new Error('Payout not found'), { statusCode: 404 });
    if (payout.status === next) return payout;
    if (payout.status === 'completed' || payout.status === 'failed') {
      throw Object.assign(new Error('Payout already resolved'), { statusCode: 409 });
    }
    return tx.payout.update({
      where: { id: payoutId },
      data: { status: next, reference: input.reference ?? payout.reference,
        processedAt: next === 'processing' ? null : new Date() },
    });
  });
}

// ─── Admin: pending payouts list ──────────────────────────────────────────────

export async function listPendingPayouts() {
  return prisma.payout.findMany({
    where: { status: { in: ['pending', 'processing'] } },
    include: {
      recipient: {
        include: {
          profile: true,
          organizerProfile: true,
        },
      },
    },
    orderBy: { requestedAt: 'asc' },
  });
}

// ─── Admin: platform revenue summary ─────────────────────────────────────────

export async function getPlatformRevenueSummary() {
  const [feeAgg, pendingPayoutAgg, completedPayoutAgg, totalGrossAgg] = await Promise.all([
    // Total platform fees collected
    prisma.payment.aggregate({
      where: { status: 'completed', platformFeeAmount: { not: null } },
      _sum: { platformFeeAmount: true },
    }),
    // Funds owed but not yet paid out
    prisma.payout.aggregate({
      where: { status: { in: ['pending', 'processing'] } },
      _sum: { amount: true },
    }),
    // Total already paid out
    prisma.payout.aggregate({
      where: { status: 'completed' },
      _sum: { amount: true },
    }),
    // Total gross revenue
    prisma.payment.aggregate({
      where: { status: 'completed' },
      _sum: { amount: true },
    }),
  ]);

  return {
    totalGrossRevenue: Number(totalGrossAgg._sum.amount ?? 0),
    totalPlatformFees: Number(feeAgg._sum.platformFeeAmount ?? 0),
    pendingPayoutBalance: Number(pendingPayoutAgg._sum.amount ?? 0),
    totalPaidOut: Number(completedPayoutAgg._sum.amount ?? 0),
    currency: 'USD',
  };
}
