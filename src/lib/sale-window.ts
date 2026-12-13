export function onSale(tier: { saleStartsAt?: Date | null; saleEndsAt?: Date | null }, now: Date) {
  return (!tier.saleStartsAt || tier.saleStartsAt <= now) && (!tier.saleEndsAt || tier.saleEndsAt > now);
}
