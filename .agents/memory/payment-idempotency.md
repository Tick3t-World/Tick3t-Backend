---
name: Payment idempotency pattern
description: How to prevent double-processing of payments and concurrent ticket issuance in this codebase
---

## The Pattern

```typescript
const claimed = await prisma.payment.updateMany({
  where: { id: paymentId, status: 'pending' },
  data: { status: 'processing' },
});
if (claimed.count === 0) return null; // already in-flight
```

**Why:** PayNow webhook and client polling can both fire when a payment completes. Both call the same fulfillment function. The `updateMany` with a conditional WHERE is an atomic compare-and-swap — only one caller transitions `pending → processing`, the other gets count=0 and returns early.

## Inventory Claim

```typescript
const claimed = await tx.ticketTier.updateMany({
  where: { id: tierId, remainingSupply: { gte: quantity } },
  data: { remainingSupply: { decrement: quantity } },
});
if (claimed.count === 0) throw 409_CONFLICT;
```

**Why:** Without the conditional WHERE, concurrent payments completing simultaneously can both read sufficientSupply=true before either decrements, causing oversell and negative remainingSupply.

## Scan Claim (Vouch)

```typescript
const claimed = await prisma.ticket.updateMany({
  where: { id: ticket.id, status: 'valid' },
  data: { status: 'used', usedAt: now },
});
if (claimed.count === 0) return buildScanResponse('invalid', ticket, 'Already used');
```

**Why:** Two validators scanning the same ticket simultaneously can both read status='valid'. The atomic claim ensures only one gets a valid result.

## Always apply this pattern for:
- Payment fulfillment (pending → processing → completed/failed)
- Inventory decrement (check sufficient stock in same WHERE clause)  
- Ticket consumption (valid → used in single atomic step)
