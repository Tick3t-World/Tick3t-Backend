export function onSale(tier: { saleStartsAt?: Date | null; saleEndsAt?: Date | null }, now: Date) {
  return (!tier.saleStartsAt || tier.saleStartsAt <= now) && (!tier.saleEndsAt || tier.saleEndsAt > now);
}

type SaleWindow = {
  saleStartsAt?: string | Date | null;
  saleEndsAt?: string | Date | null;
  tierType?: string;
};

export function validateWindow(tier: SaleWindow, eventStart: Date, requireLiveWindow = true) {
  const start = tier.saleStartsAt ? new Date(tier.saleStartsAt).getTime() : 0;
  const end = tier.saleEndsAt ? new Date(tier.saleEndsAt).getTime() : eventStart.getTime();
  if ((tier.tierType === 'early_bird' && !tier.saleEndsAt) || !(start < end && end <= eventStart.getTime())
      || (requireLiveWindow && end <= Date.now())) {
    throw Object.assign(new Error('Ticket sales must end after opening and by the event start'), { statusCode: 400 });
  }
}

export function validateCapacity(capacity: number, allocated: number) {
  if (allocated > capacity) {
    throw Object.assign(new Error('Ticket quantities exceed the event capacity'), { statusCode: 409 });
  }
}

type Inventory = {
  saleStartsAt?: Date | null;
  saleEndsAt?: Date | null;
  totalSupply: number;
  remainingSupply: number;
};

export function saleSummary(tiers: Inventory[], startsAt: Date, now: Date) {
  let nextSaleAt: Date | null = null;
  let activeCapacity = 0;
  let onSaleNow = false;
  for (const tier of tiers) {
    if (startsAt <= now) break;
    if (onSale(tier, now)) {
      activeCapacity += tier.totalSupply;
      if (tier.remainingSupply > 0) onSaleNow = true;
    } else if (tier.remainingSupply > 0 && tier.saleStartsAt && tier.saleStartsAt > now &&
        tier.saleStartsAt < startsAt && (!tier.saleEndsAt || tier.saleEndsAt > tier.saleStartsAt) &&
        (!nextSaleAt || tier.saleStartsAt < nextSaleAt)) {
      nextSaleAt = tier.saleStartsAt;
    }
  }
  const soldOut = startsAt > now && tiers.length > 0 && tiers.every(tier => tier.remainingSupply === 0);
  const saleStatus = onSaleNow ? 'open' : nextSaleAt ? 'scheduled' : soldOut ? 'sold_out' : 'closed';
  return { nextSaleAt, saleStatus, activeCapacity };
}
