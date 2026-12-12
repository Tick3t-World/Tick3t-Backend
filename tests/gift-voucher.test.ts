import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateVoucherDiscount, voucherPreviewInput, createVoucherInput } from '../src/services/voucher.service';
import { giftQuoteInput } from '../src/services/gift-card.service';

test('fixed discounts never exceed subtotal', () => {
  assert.equal(calculateVoucherDiscount(500, 1000, null), 500);
  assert.equal(calculateVoucherDiscount(500, 100, null), 100);
});
test('percentage discounts round down in minor units', () => {
  assert.equal(calculateVoucherDiscount(999, null, 1250), 124);
  assert.equal(calculateVoucherDiscount(999, null, 10000), 999);
});
test('invalid discount configurations fail closed', () => {
  for (const args of [[100, 10, 100], [100, null, 10001], [100, -1, null], [-1, 10, null], [1.5, 10, null]] as [number, number|null, number|null][]) {
    assert.throws(() => calculateVoucherDiscount(...args));
  }
});
test('voucher previews reject invalid quantity and client prices', () => {
  const base = {code:'TEST',eventId:'event',ticketTierId:'tier',quantity:1};
  assert.ok(voucherPreviewInput.safeParse(base).success);
  for (const quantity of [0, 11, 1.5]) assert.equal(voucherPreviewInput.safeParse({...base,quantity}).success,false);
  assert.equal(voucherPreviewInput.safeParse({...base,subtotalMinor:1}).success,false);
});
test('gift quotes enforce value and target restrictions', () => {
  const base = {amountMinor:2500,currency:'USD',recipientEmail:'recipient@example.test',design:'Signature',scope:'universal'};
  assert.ok(giftQuoteInput.safeParse(base).success);
  for (const amountMinor of [0,99,100001,100.5]) assert.equal(giftQuoteInput.safeParse({...base,amountMinor}).success,false);
  assert.equal(giftQuoteInput.safeParse({...base,scope:'event'}).success,false);
  assert.ok(giftQuoteInput.safeParse({...base,scope:'event',targetId:'event'}).success);
  assert.equal(giftQuoteInput.safeParse({...base,targetId:'event'}).success,false);
});
