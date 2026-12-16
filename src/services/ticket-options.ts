import { config } from '../config';
import { getSmilePaySandbox } from '../lib/smilepay';
import { smileSandboxReturnUrls } from './smile-ticket-checkout.service';

// Publication and checkout must use the same gateway and callback checks.
export function checkoutConfig() {
  const gateway = getSmilePaySandbox();
  const urls = smileSandboxReturnUrls(config.frontendUrl, config.apiBaseUrl);
  return gateway && urls ? { gateway, urls } : null;
}

export function assertTicketOptions(tiers: ReadonlyArray<{ price: number | { toNumber(): number }; currency?: string }>) {
  if (tiers.some(tier => (tier.currency ?? 'USD') !== 'USD')) {
    throw Object.assign(new Error('Only USD ticket tiers are supported'), { statusCode: 400 });
  }
  if (tiers.some(tier => Number(tier.price) > 0) && !checkoutConfig()) {
    throw Object.assign(new Error('Paid checkout is unavailable. Keep this event in draft or use free tiers.'), { statusCode: 409 });
  }
}
