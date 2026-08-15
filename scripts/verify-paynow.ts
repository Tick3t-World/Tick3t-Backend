/**
 * PayNow smoke test
 * Run: npx tsx scripts/verify-paynow.ts
 *
 * Checks:
 *  1. PAYNOW_INTEGRATION_ID and PAYNOW_INTEGRATION_KEY are set
 *  2. Initiates a $0.01 test transaction and verifies PayNow accepts it
 *  3. Verifies webhook signature round-trip with canonical field order
 */
import { createHash, timingSafeEqual } from 'crypto';
import { config } from '../src/config/index';

const PAYNOW_INITIATE_URL = 'https://www.paynow.co.zw/interface/initiatetransaction';

function md5Upper(values: string[], key: string): string {
  const str = values.join('') + key;
  return createHash('md5').update(str).digest('hex').toUpperCase();
}

function parseResponse(body: string): Record<string, string> {
  return Object.fromEntries(
    body.split('&').map((p) => {
      const [k, ...vs] = p.split('=');
      return [decodeURIComponent(k), decodeURIComponent(vs.join('='))];
    })
  );
}

async function main() {
  console.log('=== PayNow smoke test ===\n');

  // 1. Credential presence
  if (!config.paynow.integrationId) {
    console.error('❌ PAYNOW_INTEGRATION_ID is not set');
    process.exit(1);
  }
  if (!config.paynow.integrationKey) {
    console.error('❌ PAYNOW_INTEGRATION_KEY is not set');
    process.exit(1);
  }
  console.log(`✅ PAYNOW_INTEGRATION_ID: ${config.paynow.integrationId}`);
  console.log(`✅ PAYNOW_INTEGRATION_KEY present`);
  console.log(`   Result URL: ${config.paynow.resultUrl}`);
  console.log(`   Return URL: ${config.paynow.returnUrl}`);

  // 2. Webhook signature round-trip test (no network required)
  console.log('\n--- Webhook signature round-trip ---');
  const WEBHOOK_FIELDS = ['reference', 'paynowreference', 'amount', 'status', 'pollurl'] as const;
  const mockCallback: Record<string, string> = {
    reference: 'T3R-TEST123-paymentid',
    paynowreference: 'PN-ABC123',
    amount: '10.00',
    status: 'Paid',
    pollurl: 'https://www.paynow.co.zw/interface/remotetransaction/xxx',
  };
  const values = WEBHOOK_FIELDS.map((f) => mockCallback[f] ?? '');
  const hash = md5Upper(values, config.paynow.integrationKey);
  mockCallback.hash = hash;

  // Re-verify
  const recomputed = md5Upper(WEBHOOK_FIELDS.map((f) => mockCallback[f] ?? ''), config.paynow.integrationKey);
  const hashBuf = Buffer.from(hash, 'utf8');
  const recomputedBuf = Buffer.from(recomputed, 'utf8');
  const valid = hashBuf.length === recomputedBuf.length && timingSafeEqual(hashBuf, recomputedBuf);
  if (!valid) {
    console.error('❌ Webhook signature round-trip FAILED');
    process.exit(1);
  }
  console.log('✅ Webhook signature round-trip passed');

  // 3. Live initiation test
  console.log('\n--- Live payment initiation ($0.01) ---');
  const reference = `T3-TEST-${Date.now()}`;
  const amount = '0.01';
  const fields: Record<string, string> = {
    id: config.paynow.integrationId,
    reference,
    amount,
    additionalinfo: 'Tick3t smoke test — ignore',
    returnurl: config.paynow.returnUrl,
    resulturl: config.paynow.resultUrl,
    status: 'Message',
    authemail: 'test@tick3t.app',
  };
  const hashValues = [
    fields.id, fields.reference, fields.amount, fields.additionalinfo,
    fields.returnurl, fields.resulturl, fields.status,
  ];
  fields.hash = md5Upper(hashValues, config.paynow.integrationKey);

  const body = Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const res = await fetch(PAYNOW_INITIATE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await res.text();
  const parsed = parseResponse(text);
  console.log('   PayNow response status:', parsed.status);

  if (parsed.status?.toLowerCase() === 'ok') {
    console.log('✅ PayNow accepted the transaction');
    console.log(`   Browser URL: ${parsed.browserurl ?? '(none — EcoCash mode?)'}`);
    console.log(`   Poll URL: ${parsed.pollurl}`);
  } else {
    console.error(`❌ PayNow rejected: ${parsed.error ?? text}`);
    process.exit(1);
  }

  console.log('\n✅ PayNow configuration is working correctly.');
}

main().catch((err) => {
  console.error('Unexpected error:', err.message);
  process.exit(1);
});
