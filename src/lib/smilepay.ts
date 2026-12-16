import { z } from 'zod';

const sandboxUrl = 'https://zbnet.zb.co.zw/wallet_sandbox_api/payments-gateway';
const endpoint = '/payments/initiate-transaction';
const referencePattern = /^T3S-[a-f0-9]{32}$/;

type HostedOrder = {
  reference: string; amountMinor: number; title: string; description: string;
  buyerEmail: string; returnUrl: string; resultUrl: string;
};
type GatewayStatus = {
  state: 'paid' | 'failed' | 'pending'; reference: string;
  currency: string | undefined; amountMinor: number | undefined;
};

export interface SmilePayGateway {
  initiate(order: HostedOrder): Promise<string>;
  status(reference: string): Promise<GatewayStatus>;
}

function gatewayUnavailable() {
  return Object.assign(new Error('Smile&Pay could not confirm the checkout'), { statusCode: 502 });
}

export function getSmilePaySandbox(): SmilePayGateway | null {
  if (process.env.NODE_ENV === 'production' || process.env.SMILEPAY_SANDBOX_ENABLED !== 'true') return null;
  const { SMILEPAY_API_KEY: key, SMILEPAY_API_SECRET: secret } = process.env;
  return key && secret ? createSmilePaySandbox(key, secret) : null;
}

export function createSmilePaySandbox(key: string, secret: string, fetcher = fetch): SmilePayGateway {
  async function request(path: string, body?: object) {
    try {
      const response = await fetcher(sandboxUrl + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-api-key': key, 'x-api-secret': secret, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw gatewayUnavailable();
      return await response.json();
    } catch {
      throw gatewayUnavailable();
    }
  }

  return {
    async initiate(order) {
      const result = z.object({
        responseCode: z.literal('00'), paymentUrl: z.string().url(),
        orderReference: z.string().optional(),
      }).safeParse(await request(endpoint, {
        orderReference: order.reference, amount: order.amountMinor / 100, currencyCode: '840',
        itemName: order.title, itemDescription: order.description, email: order.buyerEmail,
        returnUrl: order.returnUrl, resultUrl: order.resultUrl,
      }));
      if (result.success === false || (result.data.orderReference && result.data.orderReference !== order.reference)) throw gatewayUnavailable();
      const url = new URL(result.data.paymentUrl);
      if (url.origin !== 'https://zbnet.zb.co.zw' || url.username || url.password || !url.pathname.startsWith('/wallet_sandbox_')) {
        throw gatewayUnavailable();
      }
      return url.href;
    },
    async status(reference) {
      if (!referencePattern.test(reference)) throw gatewayUnavailable();
      const result = z.object({
        orderReference: z.string(), status: z.string(),
        currency: z.string().optional(), currencyCode: z.union([z.string(), z.number()]).optional(),
        amount: z.union([z.string(), z.number()]).optional(),
      }).safeParse(await request('/payments/transaction/' + encodeURIComponent(reference) + '/status/check'));
      if (result.success === false || result.data.orderReference !== reference) throw gatewayUnavailable();
      const value = result.data;
      const currencyCode = value.currencyCode === undefined ? undefined : String(value.currencyCode);
      const currency = (!value.currency || value.currency === 'USD') && (!currencyCode || currencyCode === '840') && (value.currency || currencyCode) ? 'USD' : undefined;
      const amountText = String(value.amount);
      const amountMinor = /^\d{1,8}(\.\d{1,2})?$/.test(amountText) ? Math.round(Number(amountText) * 100) : undefined;
      const status = value.status.toUpperCase();
      const state = status === 'PAID' ? 'paid' : ['FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED'].includes(status) ? 'failed' : 'pending';
      return { reference, currency, amountMinor, state };
    },
  };
}

export function isSmilePayReference(value: string) {
  return referencePattern.test(value);
}
