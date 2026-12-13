import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import prisma from '../src/lib/prisma';
import type { SmilePayGateway } from '../src/lib/smilepay';
import { registerMerchant, createMerchantBranch } from '../src/services/merchant.service';
import { beginSmileGiftCheckout, refreshSmileGiftCheckout } from '../src/services/smile-gift-checkout.service';
import { smileSandboxReturnUrls } from '../src/services/smile-ticket-checkout.service';

test('Smile&Pay sandbox issues gifts and vouchers once after exact payment confirmation', async () => {
  const [owner, buyer] = await Promise.all(['owner', 'buyer'].map(name => prisma.user.create({
    data: { email: `${name}-${randomUUID()}@example.test`, emailVerifiedAt: new Date() },
  })));
  const merchant = await registerMerchant(owner.id, { legalName: 'Checkout merchant', displayName: 'Checkout merchant', country: 'ZW' });
  await createMerchantBranch(owner.id, merchant.id, { name: 'Outside', address: 'Fixture address' });
  await prisma.merchant.update({ where: { id: merchant.id }, data: { status: 'verified' } });
  await prisma.merchantRetailFeePolicy.create({ data: { merchantId: merchant.id, basisPoints: 500, updatedBy: owner.id } });
  const catalogue = {
    merchantId: merchant.id, status: 'published' as const, title: 'Gift', description: 'Gift', terms: 'Fixture terms',
    brandColor: '#000000', accentColor: '#ffffff', salePriceMinor: 1000,
  };
  const branded = await prisma.merchantGiftProduct.create({ data: { ...catalogue, kind: 'stored_value', faceValueMinor: 1000 } });
  const voucher = await prisma.merchantGiftProduct.create({ data: { ...catalogue, kind: 'paid_voucher' } });
  const urls = smileSandboxReturnUrls('https://web.example.test', 'https://api.example.test')!;
  const recipientEmail = 'recipient@example.test';
  let initCount = 0;
  let amountMinor = 1000;
  let state: 'pending' | 'paid' | 'failed' = 'pending';
  const gateway: SmilePayGateway = {
    async initiate(order) {
      initCount++;
      assert.equal(order.amountMinor, 1000);
      assert.match(order.returnUrl, /giftCheckout=/);
      return 'https://zbnet.zb.co.zw/wallet_sandbox_checkout?test=only';
    },
    async status(reference) { return { reference, state, amountMinor, currency: 'USD' }; },
  };

  try {
    const multi = {
      kind: 'multi_store' as const, key: randomUUID(),
      purchase: { merchantIds: [merchant.id], amountMinor: 1000, currency: 'USD', recipientEmail },
    };
    const first = await beginSmileGiftCheckout(buyer.id, multi, gateway, urls);
    const second = await beginSmileGiftCheckout(buyer.id, multi, gateway, urls);
    assert.equal(first.paymentId, second.paymentId);
    assert.equal(second.reused, true);
    assert.equal(initCount, 1);
    assert.equal((await prisma.giftCheckoutKey.findUniqueOrThrow({ where: { paymentId: first.paymentId } })).redirectUrl?.startsWith('https://zbnet.zb.co.zw/'), true);
    assert.equal(await refreshSmileGiftCheckout({ id: first.paymentId, userId: owner.id }, gateway), null);
    assert.equal((await refreshSmileGiftCheckout({ id: first.paymentId, userId: buyer.id }, gateway))?.fulfillmentStatus, 'not_issued');

    state = 'paid';
    amountMinor = 999;
    await assert.rejects(refreshSmileGiftCheckout({ id: first.paymentId }, gateway), /confirmation mismatch/);
    assert.equal(await prisma.giftCard.count({ where: { purchaserId: buyer.id } }), 0);
    amountMinor = 1000;
    const multiResult = await Promise.all([
      refreshSmileGiftCheckout({ id: first.paymentId }, gateway),
      refreshSmileGiftCheckout({ id: first.paymentId }, gateway),
    ]);
    assert.deepEqual(multiResult.map(row => row?.fulfillmentStatus), ['issued', 'issued']);

    const brandedOrder = await beginSmileGiftCheckout(buyer.id, {
      kind: 'branded', key: randomUUID(), purchase: { productId: branded.id, recipientEmail, message: 'Enjoy' },
    }, gateway, urls);
    assert.equal((await refreshSmileGiftCheckout({ id: brandedOrder.paymentId }, gateway))?.fulfillmentStatus, 'issued');
    const paidVoucher = await beginSmileGiftCheckout(buyer.id, {
      kind: 'paid_voucher', key: randomUUID(), purchase: { productId: voucher.id, recipientEmail },
    }, gateway, urls);
    const voucherResult = await Promise.all([
      refreshSmileGiftCheckout({ id: paidVoucher.paymentId }, gateway),
      refreshSmileGiftCheckout({ id: paidVoucher.paymentId }, gateway),
    ]);
    assert.deepEqual(voucherResult.map(row => row?.fulfillmentStatus), ['issued', 'issued']);
    assert.equal(await prisma.giftCard.count({ where: { purchaserId: buyer.id, notificationSubmittedAt: null } }), 2);
    assert.equal(await prisma.retailVoucherEntitlement.count({ where: { paymentId: paidVoucher.paymentId } }), 1);

    const failed = await beginSmileGiftCheckout(buyer.id, { ...multi, key: randomUUID() }, gateway, urls);
    state = 'failed';
    assert.equal((await refreshSmileGiftCheckout({ id: failed.paymentId }, gateway))?.status, 'failed');
    assert.equal(await prisma.giftCard.count({ where: { paymentId: failed.paymentId } }), 0);
  } finally {
    await prisma.giftCardEntry.deleteMany({ where: { card: { purchaserId: buyer.id } } });
    await prisma.giftMerchantRestriction.deleteMany({ where: { giftCard: { purchaserId: buyer.id } } });
    await prisma.giftCard.deleteMany({ where: { purchaserId: buyer.id } });
    await prisma.retailVoucherEntitlement.deleteMany({ where: { purchaserId: buyer.id } });
    await prisma.giftCheckoutKey.deleteMany({ where: { userId: buyer.id } });
    await prisma.payment.deleteMany({ where: { userId: buyer.id } });
    await prisma.merchantGiftProduct.deleteMany({ where: { merchantId: merchant.id } });
    await prisma.merchantRetailFeePolicy.deleteMany({ where: { merchantId: merchant.id } });
    await prisma.merchantBranch.deleteMany({ where: { merchantId: merchant.id } });
    await prisma.merchantMember.deleteMany({ where: { merchantId: merchant.id } });
    await prisma.merchant.delete({ where: { id: merchant.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, buyer.id] } } });
    await prisma.$disconnect();
  }
});
