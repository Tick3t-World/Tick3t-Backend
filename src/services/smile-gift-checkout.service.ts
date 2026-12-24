import { Prisma } from '@prisma/client';
import type { SmilePayGateway } from '../lib/smilepay';
import prisma from '../lib/prisma';
import { confirmGiftFunding } from './gift-card.service';
import { getRetailCheckoutStatus, prepareGiftCheckoutForGateway, type GiftCheckoutKind } from './gift-checkout-initiation.service';
import { validateGiftPaymentConfirmation } from './gift-payment-verification';
import { issuePaidRetailVoucher } from './retail-voucher.service';
import type { smileSandboxReturnUrls } from './smile-ticket-checkout.service';

export async function beginSmileGiftCheckout(
  userId: string,
  input: { kind: GiftCheckoutKind; key: string; purchase: unknown },
  gateway: SmilePayGateway,
  urls: NonNullable<ReturnType<typeof smileSandboxReturnUrls>>,
) {
  const result = await prepareGiftCheckoutForGateway(userId, input.purchase, input.key, input.kind, 'smilepay_zw');
  if (!result.reused) {
    const buyer = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    const returnUrl = new URL('/marketplace/gift-cards-vouchers', urls.frontendUrl);
    returnUrl.searchParams.set('giftCheckout', result.paymentId);
    let redirectUrl: string;
    try {
      redirectUrl = await gateway.initiate({
        reference: result.reference, amountMinor: result.amountMinor, buyerEmail: buyer.email,
        title: input.kind === 'paid_voucher' ? 'Tick3t retail voucher' : 'Tick3t gift card',
        description: input.kind === 'tick3t' ? 'Sandbox Tick3t gift card' : 'Sandbox retail gift', returnUrl: returnUrl.href, resultUrl: urls.resultUrl,
      });
    } catch {
      // Preserve the original payment for authenticated reconciliation after a network interruption.
      return { ...await getRetailCheckoutStatus(userId, result.paymentId), reused: false };
    }
    await prisma.giftCheckoutKey.update({ where: { paymentId: result.paymentId }, data: { redirectUrl } });
  }
  return { ...await getRetailCheckoutStatus(userId, result.paymentId), reused: result.reused };
}

export async function refreshSmileGiftCheckout(criteria: Prisma.PaymentWhereInput, gateway: SmilePayGateway) {
  const payment = await prisma.payment.findFirst({
    where: { AND: [criteria, { paymentMethod: 'smilepay_zw', giftCheckoutKey: { isNot: null } }] },
    include: { giftCard: { select: { id: true } }, retailVoucher: { select: { id: true } } },
  });
  if (!payment || !payment.providerReference) return null;
  const currentStatus = () => getRetailCheckoutStatus(payment.userId, payment.id);
  if (payment.giftCard || payment.retailVoucher || !['pending', 'completed'].includes(payment.status)) return currentStatus();

  const evidence = await gateway.status(payment.providerReference);
  if (evidence.reference !== payment.providerReference) throw Object.assign(new Error('Checkout reference did not match'), { statusCode: 502 });
  if (evidence.state === 'failed') {
    await prisma.payment.updateMany({ where: { id: payment.id, status: 'pending' }, data: { status: 'failed' } });
    return currentStatus();
  }
  if (evidence.state !== 'paid') return currentStatus();
  const confirmed = validateGiftPaymentConfirmation({
    reference: payment.providerReference, currency: payment.currency, amountMinor: payment.amount.mul(100).toNumber(),
  }, { reference: evidence.reference, currency: evidence.currency, amountMinor: evidence.amountMinor, status: 'paid' });
  const meta = payment.metadataJson as { type?: string } | null;
  if (meta?.type === 'gift_card') {
    await confirmGiftFunding(payment.id, confirmed, { notify: false });
  } else if (meta?.type === 'retail_voucher') {
    try {
      await issuePaidRetailVoucher(payment.id, confirmed);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002', 'P2034'].includes(error.code) ||
        !await prisma.retailVoucherEntitlement.findUnique({ where: { paymentId: payment.id } })) throw error;
    }
  } else {
    throw new Error('Unsupported sandbox gift payment');
  }
  return currentStatus();
}
