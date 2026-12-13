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

export async function getBalance(userId: string): Promise<{
  earned: number;
  reserved: number;
  pending: number;
  available: number;
  currency: string;
}> {
  const [earnedAgg, reservedAgg] = await Promise.all([
    // Total earned: sum of recipientAmount on completed payments
    prisma.payment.aggregate({
      where: { recipientId: userId, currency: 'USD', status: 'completed' },
      _sum: { recipientAmount: true },
    }),
    // Reserved: sum of payout amounts in-flight or already paid out
    prisma.payout.groupBy({
      by: ['status'],
      where: {
        recipientId: userId,
        currency: 'USD',
        status: { in: ['pending', 'processing', 'completed'] },
      },
      _sum: { amount: true },
    }),
  ]);

  const earned = Number(earnedAgg._sum.recipientAmount ?? 0);
  const cents = (row: typeof reservedAgg[number]) => Math.round(Number(row._sum.amount ?? 0) * 100);
  const reserved = reservedAgg.reduce((total, row) => total + cents(row), 0) / 100;
  const pending = reservedAgg.reduce((total, row) => total + (row.status === 'completed' ? 0 : cents(row)), 0) / 100;
  const available = Math.max(0, Math.round((earned - reserved) * 100) / 100);

  return { earned, reserved, pending, available, currency: 'USD' };
}

// ─── Payout history ───────────────────────────────────────────────────────────

export async function getPayoutHistory(userId: string) {
  const [payouts, balance] = await Promise.all([
    prisma.payout.findMany({
      where: { recipientId: userId },
      orderBy: { requestedAt: 'desc' },
      take: 50,
    }),
    getBalance(userId),
  ]);

  return { payouts, balance };
}

// ─── Request payout ───────────────────────────────────────────────────────────

export async function requestPayout(userId: string, input: {
  amount: number;
  method: 'ton_wallet' | 'bank_transfer';
  notes?: string;
}) {
  if (input.amount <= 0) {
    throw Object.assign(new Error('Payout amount must be greater than zero'), { statusCode: 400 });
  }

  // Determine recipient type and validate wallet address outside the transaction
  const [organizerProfile, profile] = await Promise.all([
    prisma.organizerProfile.findUnique({ where: { id: userId } }),
    prisma.profile.findUnique({ where: { id: userId } }),
  ]);
  const recipientType = organizerProfile ? 'organizer' : 'seller';

  if (input.method === 'ton_wallet') {
    configuredTonRate();
    const walletAddress = profile?.tonWalletAddress ?? (organizerProfile as any)?.tonWalletAddress;
    if (!walletAddress) {
      throw Object.assign(
        new Error('No TON wallet address on file — add one to your profile before requesting a TON payout'),
        { statusCode: 400 }
      );
    }
  }

  // Atomic balance check + payout creation using SERIALIZABLE isolation.
  // This prevents two concurrent requests from both reading the same available
  // balance and each creating a payout that together exceed the earned total.
  return prisma.$transaction(async (tx) => {
    // Re-compute balance inside the transaction so concurrent requests serialize
    const [earnedAgg, reservedAgg] = await Promise.all([
      tx.payment.aggregate({
        where: { recipientId: userId, currency: 'USD', status: 'completed' },
        _sum: { recipientAmount: true },
      }),
      tx.payout.aggregate({
        where: { recipientId: userId, currency: 'USD', status: { in: ['pending', 'processing', 'completed'] } },
        _sum: { amount: true },
      }),
    ]);

    const earned = Number(earnedAgg._sum.recipientAmount ?? 0);
    const reserved = Number(reservedAgg._sum.amount ?? 0);
    const available = Math.max(0, Math.round((earned - reserved) * 100) / 100);

    if (input.amount > available) {
      throw Object.assign(
        new Error(`Requested amount $${input.amount.toFixed(2)} exceeds available balance $${available.toFixed(2)}`),
        { statusCode: 400 }
      );
    }

    return tx.payout.create({
      data: {
        recipientId: userId,
        recipientType: recipientType as any,
        amount: input.amount,
        currency: 'USD',
        method: input.method,
        status: 'pending',
        notes: input.notes,
      },
    });
  }, { isolationLevel: 'Serializable' });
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
  const payout = await prisma.payout.findUnique({ where: { id: payoutId } });
  if (!payout) throw Object.assign(new Error('Payout not found'), { statusCode: 404 });
  if (payout.status === 'completed' && input.action !== 'mark_completed') {
    throw Object.assign(new Error('Payout already completed'), { statusCode: 409 });
  }

  const statusMap: Record<string, string> = {
    mark_processing: 'processing',
    mark_completed: 'completed',
    mark_failed: 'failed',
  };
  const newStatus = statusMap[input.action];
  if (!newStatus) throw Object.assign(new Error('Unknown action'), { statusCode: 400 });

  return prisma.payout.update({
    where: { id: payoutId },
    data: {
      status: newStatus as any,
      reference: input.reference ?? payout.reference,
      processedAt: newStatus === 'completed' ? new Date() : payout.processedAt,
    },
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
