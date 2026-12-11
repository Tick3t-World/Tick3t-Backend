import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGiftPaymentConfirmation } from '../src/services/gift-payment-verification';

test('gift funding confirmation requires exact reference, currency, amount and paid status', () => {
 const expected={reference:'provider-ref',currency:'USD',amountMinor:2500};
 const paid={...expected,status:'paid'};
 assert.deepEqual(validateGiftPaymentConfirmation(expected,paid),paid);
 for(const evidence of [{...paid,amountMinor:2499},{...paid,amountMinor:2501},{...paid,currency:'EUR'},{...paid,reference:'other'},{...paid,status:'pending'},{...paid,amountMinor:NaN},{...paid,amountMinor:'2500'}]){
  assert.throws(()=>validateGiftPaymentConfirmation(expected,evidence));
 }
});
